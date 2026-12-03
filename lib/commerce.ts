import Product from '@/models/Product';
import CurrencyRate from '@/models/CurrencyRate';
import CommerceConfig from '@/models/CommerceConfig';
import Coupon from '@/models/Coupon';
import CheckoutQuote from '@/models/CheckoutQuote';
import { convertFromUSD, formatMoney, getCurrencyDigits, roundMoney } from '@/lib/money';
import { nairaRateFor, productPriceCurrency } from '@/lib/productPricing';
import {
  type ChargeableQuote,
  type GatewayCharge,
  type GatewayConfig,
  paystackChargeFor,
  paystackSettlementCurrency,
} from '@/lib/paymentGateways';

export type QuoteInputItem = {
  id: string;
  quantity: number;
  size?: string;
  color?: string;
};

export type CreateQuoteInput = {
  items: QuoteInputItem[];
  currency: string;
  country: string;
  couponCode?: string;
  express?: boolean;
};

const isDiscountActive = (discount: any, now: Date) =>
  Boolean(discount?.enabled && discount.value > 0) &&
  (!discount.startsAt || new Date(discount.startsAt) <= now) &&
  (!discount.endsAt || new Date(discount.endsAt) >= now);

const normalizeOption = (value: unknown) => String(value ?? '').trim().toLowerCase();

// Sizes are stored as strings; colors may be legacy strings or { name, hex }
// subdocuments, and carts persist selections made before an admin edit, so
// matching must survive whitespace, casing, and format drift.
export function matchProductSize(sizes: unknown, selected: string): string | null {
  if (!Array.isArray(sizes)) return null;
  const target = normalizeOption(selected);
  const match = sizes.find((size) => normalizeOption(size) === target);
  return match === undefined ? null : String(match).trim();
}

export function matchProductColor(colors: unknown, selected: string): string | null {
  if (!Array.isArray(colors)) return null;
  const target = normalizeOption(selected);
  const match = colors.find((color: any) => typeof color === 'string'
    ? normalizeOption(color) === target
    : normalizeOption(color?.name) === target || normalizeOption(color?.hex) === target);
  if (match === undefined) return null;
  return typeof match === 'string' ? match.trim() : String(match.name ?? '').trim();
}

export function allocateProportionally(total: number, weights: number[], digits: number) {
  const factor = 10 ** digits;
  const totalUnits = Math.max(0, Math.round(total * factor));
  const positiveTotal = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (!positiveTotal || !totalUnits) return weights.map(() => 0);
  let remainingUnits = totalUnits;
  let remainingWeight = positiveTotal;
  return weights.map((rawWeight, index) => {
    const weight = Math.max(0, rawWeight);
    if (!weight) return 0;
    const isLastWeightedLine = !weights.slice(index + 1).some((nextWeight) => nextWeight > 0);
    const units = isLastWeightedLine ? remainingUnits : Math.round(remainingUnits * weight / remainingWeight);
    remainingUnits -= units;
    remainingWeight -= weight;
    return units / factor;
  });
}

/**
 * The commerce settings for read-only pages (the storefront snapshot, the
 * public config endpoint). It never writes: when no settings have been saved
 * yet it answers with the schema defaults, so a storefront read cannot fail
 * just because the database refuses to create the settings document.
 */
export async function readCommerceConfig() {
  const saved = await CommerceConfig.findOne({ key: 'default' }).lean();
  return saved ?? new CommerceConfig({ key: 'default' }).toObject();
}

export async function getCommerceConfig() {
  return CommerceConfig.findOneAndUpdate(
    { key: 'default' },
    {
      $setOnInsert: { key: 'default' },
      // Per-gateway currency allowlists are gone: Paystack charges in the
      // currency its account settles in, so the allowlist could only ever
      // hide the gateway from customers it can in fact charge.
      $unset: { paystackCurrencies: 1, flutterwaveCurrencies: 1 },
    },
    { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
  );
}

/**
 * The charge Paystack will present for a quote, in the currency the account
 * settles in. Returns null when the settlement currency has no active stored
 * rate to convert with, which is the one case where Paystack cannot be
 * offered — the customer is shown the remaining gateways instead of being
 * sent to a charge the gateway would reject.
 */
export async function resolvePaystackCharge(quote: ChargeableQuote, config: GatewayConfig | null | undefined): Promise<GatewayCharge | null> {
  const currency = paystackSettlementCurrency(config);
  if (String(quote.currency).trim().toUpperCase() === currency) {
    return paystackChargeFor(quote, { currency, rate: 1, digits: Number(quote.currencyDigits ?? 2) });
  }
  const stored = await CurrencyRate.findOne({ code: currency, isActive: true }).lean() as { rate?: number; decimalPlaces?: number } | null;
  const rate = Number(stored?.rate);
  // Quotes are based in USD, so a USD charge needs no stored rate to convert
  // with even when USD is absent from the rate table.
  if (!Number.isFinite(rate) || rate <= 0) {
    return currency === 'USD' ? paystackChargeFor(quote, { currency, rate: 1, digits: 2 }) : null;
  }
  const digits = Number.isInteger(stored?.decimalPlaces) ? Number(stored?.decimalPlaces) : getCurrencyDigits(currency);
  return paystackChargeFor(quote, { currency, rate, digits });
}

export async function releaseExpiredCouponReservations() {
  const expired = await CheckoutQuote.find({
    couponReserved: true,
    couponConsumed: false,
    status: 'initialized',
    expiresAt: { $lte: new Date() },
  }).select('_id couponId');
  for (const quote of expired) {
    const claimed = await CheckoutQuote.updateOne(
      { _id: quote._id, couponReserved: true, couponConsumed: false },
      { $set: { couponReserved: false, status: 'expired' } },
    );
    if (claimed.modifiedCount && quote.couponId) {
      await Coupon.updateOne({ _id: quote.couponId, reservedCount: { $gt: 0 } }, { $inc: { reservedCount: -1 } });
    }
  }
}

export async function createCheckoutQuote(input: CreateQuoteInput) {
  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 50) {
    throw new Error('Your cart is empty or contains too many lines.');
  }
  const country = input.country?.trim();
  if (!country) throw new Error('Please select a delivery country.');

  const currencyCode = input.currency?.trim().toUpperCase();
  const currency = await CurrencyRate.findOne({ code: currencyCode, isActive: true });
  if (!currency || !Number.isFinite(currency.rate) || currency.rate <= 0) {
    throw new Error('The selected currency is not available.');
  }

  const config = await getCommerceConfig();
  const ids = [...new Set(input.items.map((item) => item.id))];
  const products = await Product.find({ _id: { $in: ids } });
  const productMap = new Map(products.map((product: any) => [String(product._id), product]));
  const now = new Date();
  const digits = Number.isInteger(currency.decimalPlaces)
    ? currency.decimalPlaces
    : getCurrencyDigits(currencyCode);
  // Naira-priced products are charged at this currency's naira rate: their
  // naira price itself in NGN, the admin's naira pricing rate elsewhere.
  // Such a cart also keeps its USD base amounts unrounded (see below).
  const nairaPriced = products.some((product: any) => productPriceCurrency(product) === 'NGN');
  const nairaRate = nairaPriced
    ? nairaRateFor(currency, currencyCode === 'NGN' ? null : await CurrencyRate.findOne({ code: 'NGN' }).lean() as { rate?: number; pricingRate?: number } | null)
    : null;

  let baseSubtotal = 0;
  let baseProductDiscount = 0;
  let eligibleCouponSubtotal = 0;
  let totalQuantity = 0;

  const items = input.items.map((line) => {
    const product: any = productMap.get(line.id);
    const quantity = Number(line.quantity);
    if (!product) throw new Error('One or more products are no longer available.');
    if (!product.inStock) throw new Error(`${product.name} is out of stock.`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new Error(`Invalid quantity for ${product.name}.`);
    }
    let lineSize = line.size || '';
    if (product.sizes?.length && line.size) {
      const matchedSize = matchProductSize(product.sizes, line.size);
      if (matchedSize === null) {
        throw new Error(`The size "${line.size}" for ${product.name} is no longer offered. Please remove it from your cart and pick a current size.`);
      }
      lineSize = matchedSize;
    }
    let lineColor = line.color || '';
    if (line.color && product.colors?.length) {
      const matchedColor = matchProductColor(product.colors, line.color);
      if (matchedColor === null) {
        throw new Error(`The color "${line.color}" for ${product.name} is no longer offered. Please remove it from your cart and pick a current color.`);
      }
      lineColor = matchedColor;
    }

    const priceCurrency = productPriceCurrency(product);
    const listPrice = Number(product.price);
    if (!Number.isFinite(listPrice) || listPrice < 0) throw new Error('A product has an invalid price.');
    if (priceCurrency === 'NGN' && !nairaRate) throw new Error(`${product.name} cannot be priced in ${currencyCode} right now.`);
    // USD prices convert to the checkout currency exactly as they always
    // have. A naira amount converts straight to the checkout currency, so a
    // customer paying in naira is charged the naira price itself, and its USD
    // base is that charge at the market rate — keeping shipping thresholds,
    // coupons, revenue and Paystack conversions on the one USD ledger.
    const chargeNaira = (amount: number) => roundMoney(amount / Number(nairaRate), digits);
    const chargedUnitPrice = priceCurrency === 'NGN' ? chargeNaira(listPrice) : convertFromUSD(listPrice, currency.rate, digits);
    const baseUnitPrice = priceCurrency === 'NGN' ? chargedUnitPrice / currency.rate : listPrice;
    let unitDiscount = 0;
    let chargedUnitDiscount = 0;
    let discountLabel = '';
    if (isDiscountActive(product.discount, now)) {
      const listDiscount = product.discount.type === 'percentage'
        ? listPrice * Math.min(Number(product.discount.value), 100) / 100
        : Math.min(Number(product.discount.value), listPrice);
      if (priceCurrency === 'NGN') {
        chargedUnitDiscount = chargeNaira(listDiscount);
        unitDiscount = chargedUnitDiscount / currency.rate;
      } else {
        unitDiscount = roundMoney(listDiscount, 2);
      }
      discountLabel = product.discount.type === 'percentage'
        ? `${product.discount.value}% off`
        : priceCurrency === 'NGN'
          ? `${formatMoney(chargedUnitDiscount, currencyCode, digits)} off`
          : `$${Number(product.discount.value).toFixed(2)} off`;
    }
    const lineBase = baseUnitPrice * quantity;
    const lineDiscount = unitDiscount * quantity;
    baseSubtotal += lineBase;
    baseProductDiscount += lineDiscount;
    totalQuantity += quantity;
    if (!unitDiscount) eligibleCouponSubtotal += lineBase;

    return {
      productId: product._id,
      name: product.name,
      image: product.images?.[0] || '',
      size: lineSize,
      color: lineColor,
      quantity,
      baseUnitPrice,
      chargedUnitPrice,
      baseDiscount: lineDiscount,
      chargedDiscount: priceCurrency === 'NGN'
        ? roundMoney(chargedUnitDiscount * quantity, digits)
        : convertFromUSD(lineDiscount, currency.rate, digits),
      discountLabel,
      expressEligible: product.expressProductionEligible !== false,
      couponEligible: !unitDiscount,
    };
  });

  if (input.express && (!config.expressEnabled || items.some((item) => !item.expressEligible))) {
    throw new Error('one or more items in the cart is not eligible for express');
  }

  let coupon: any = null;
  let baseCouponDiscount = 0;
  const couponCode = input.couponCode?.trim().toUpperCase();
  if (couponCode) {
    coupon = await Coupon.findOne({ code: couponCode });
    if (!coupon || !coupon.active || (coupon.startsAt && coupon.startsAt > now) || (coupon.endsAt && coupon.endsAt < now)) {
      throw new Error('This coupon is invalid or expired.');
    }
    if (eligibleCouponSubtotal < Number(coupon.minimumSubtotal || 0)) {
      throw new Error('The eligible subtotal does not meet this coupon minimum.');
    }
    if (coupon.usageLimit && coupon.usedCount + coupon.reservedCount >= coupon.usageLimit) {
      throw new Error('This coupon has reached its usage limit.');
    }
    baseCouponDiscount = coupon.type === 'percentage'
      ? eligibleCouponSubtotal * Math.min(Number(coupon.value), 100) / 100
      : Math.min(Number(coupon.value), eligibleCouponSubtotal);
    if (coupon.maximumDiscount) baseCouponDiscount = Math.min(baseCouponDiscount, coupon.maximumDiscount);
    // USD-priced carts are quoted on the cent-rounded USD ledger they always
    // have been. Naira lines put fractions of a cent on it, and rounding
    // there would pull the customer's charge off the naira prices they saw,
    // so a cart holding them rounds only in the checkout currency.
    if (!nairaPriced) baseCouponDiscount = roundMoney(baseCouponDiscount, 2);
  }

  const couponWeights = items.map((item) => item.couponEligible ? item.baseUnitPrice * item.quantity : 0);
  const baseCouponAllocations = allocateProportionally(baseCouponDiscount, couponWeights, 2);
  const chargedCouponAllocations = allocateProportionally(convertFromUSD(baseCouponDiscount, currency.rate, digits), couponWeights, digits);
  const quotedItems = items.map((item, index) => {
    const { expressEligible: _expressEligible, couponEligible: _couponEligible, ...quotedItem } = item;
    return { ...quotedItem, baseCouponDiscount: baseCouponAllocations[index], chargedCouponDiscount: chargedCouponAllocations[index] };
  });

  const discountedMerchandise = Math.max(0, baseSubtotal - baseProductDiscount - baseCouponDiscount);
  const shippingRegion = country.toLowerCase() === 'nigeria' ? 'nigeria' : 'international';
  const shippingFee = shippingRegion === 'nigeria'
    ? Number(config.nigeriaShippingFee)
    : Number(config.internationalShippingFee);
  const threshold = shippingRegion === 'nigeria'
    ? Number(config.nigeriaFreeShippingThreshold)
    : Number(config.internationalFreeShippingThreshold);
  const thresholdMerchandise = nairaPriced ? roundMoney(discountedMerchandise, 2) : discountedMerchandise;
  const baseShipping = threshold > 0 && thresholdMerchandise >= threshold ? 0 : shippingFee;
  const baseExpressFee = input.express ? Number(config.expressFeePerUnit) * totalQuantity : 0;
  const exactBaseTotal = discountedMerchandise + baseExpressFee + baseShipping;
  const baseTotal = roundMoney(exactBaseTotal, 2);
  const expiresAt = new Date(Date.now() + Number(config.quoteLifetimeMinutes || 15) * 60_000);
  const reference = `CRL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  const quote = await CheckoutQuote.create({
    reference,
    currency: currencyCode,
    exchangeRate: currency.rate,
    currencyDigits: digits,
    country,
    shippingRegion,
    items: quotedItems,
    couponId: coupon?._id,
    couponCode: coupon?.code,
    express: Boolean(input.express),
    productionMessage: input.express ? config.expressProductionMessage : config.standardProductionMessage,
    baseSubtotal: roundMoney(baseSubtotal, 2),
    subtotal: convertFromUSD(baseSubtotal, currency.rate, digits),
    baseProductDiscount: roundMoney(baseProductDiscount, 2),
    productDiscount: convertFromUSD(baseProductDiscount, currency.rate, digits),
    baseCouponDiscount: roundMoney(baseCouponDiscount, 2),
    couponDiscount: convertFromUSD(baseCouponDiscount, currency.rate, digits),
    baseExpressFee,
    expressFee: convertFromUSD(baseExpressFee, currency.rate, digits),
    baseShipping,
    shipping: convertFromUSD(baseShipping, currency.rate, digits),
    baseTotal,
    total: convertFromUSD(nairaPriced ? exactBaseTotal : baseTotal, currency.rate, digits),
    expiresAt,
  });
  return quote;
}

export function serializeQuote(quote: any) {
  return {
    id: String(quote._id),
    reference: quote.reference,
    currency: quote.currency,
    exchangeRate: quote.exchangeRate,
    currencyDigits: quote.currencyDigits,
    country: quote.country,
    shippingRegion: quote.shippingRegion,
    items: quote.items,
    couponCode: quote.couponCode || '',
    express: quote.express,
    productionMessage: quote.productionMessage,
    subtotal: quote.subtotal,
    productDiscount: quote.productDiscount,
    couponDiscount: quote.couponDiscount,
    expressFee: quote.expressFee,
    shipping: quote.shipping,
    total: quote.total,
    expiresAt: quote.expiresAt,
  };
}
