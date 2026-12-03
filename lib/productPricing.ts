import { formatMoney } from '@/lib/money';

// A product's price is entered in one of these currencies. Products saved
// before naira pricing existed carry no currency and are priced in USD.
export const PRODUCT_PRICE_CURRENCIES = ['NGN', 'USD'] as const;
export type ProductPriceCurrency = (typeof PRODUCT_PRICE_CURRENCIES)[number];

export function productPriceCurrency(product: { priceCurrency?: string | null }): ProductPriceCurrency {
  return product.priceCurrency === 'NGN' ? 'NGN' : 'USD';
}

/** A product's price as the admin entered it, in its own currency. */
export function formatListPrice(product: { price: number; priceCurrency?: string | null }) {
  const currency = productPriceCurrency(product);
  return formatMoney(product.price, currency, currency === 'NGN' ? 0 : 2);
}

/**
 * Naira per one unit of `currency`, for converting naira-priced products.
 * Customers paying in naira pay the naira price itself. Every other currency
 * goes through the naira pricing rate (₦ per $1) set on the NGN currency, or
 * the NGN market rate when none is set, and then from USD at its own rate.
 * Null when there is no NGN rate to convert with.
 */
export function nairaRateFor(
  currency: { code: string; rate: number },
  naira: { rate?: number | null; pricingRate?: number | null } | null | undefined,
): number | null {
  if (currency.code === 'NGN') return 1;
  const nairaPerDollar = Number(naira?.pricingRate) > 0 ? Number(naira?.pricingRate) : Number(naira?.rate);
  const rate = Number(currency.rate);
  return nairaPerDollar > 0 && rate > 0 ? nairaPerDollar / rate : null;
}

/**
 * A product amount, held in the product's own price currency, expressed in
 * `currency`. USD prices convert at the currency's rate exactly as they always
 * have; naira prices divide by its naira rate. NaN when it cannot be priced.
 */
export function convertProductPrice(
  amount: number,
  priceCurrency: ProductPriceCurrency,
  currency: { code: string; rate: number; nairaRate?: number | null },
): number {
  if (priceCurrency === 'USD') return amount * currency.rate;
  if (currency.code === 'NGN') return amount;
  return currency.nairaRate ? amount / currency.nairaRate : NaN;
}

export function getActiveProductPrice(product: { price: number; priceCurrency?: string | null; discount?: { enabled?: boolean; type?: string; value?: number; startsAt?: string; endsAt?: string } }, now = new Date()) {
  const currency = productPriceCurrency(product);
  const discount = product.discount;
  const active = Boolean(discount?.enabled && Number(discount.value) > 0)
    && (!discount?.startsAt || new Date(discount.startsAt) <= now)
    && (!discount?.endsAt || new Date(discount.endsAt) >= now);
  if (!active) return { price: product.price, originalPrice: product.price, discounted: false, currency };
  const reduction = discount?.type === 'fixed' ? Number(discount.value) : product.price * Math.min(Number(discount?.value), 100) / 100;
  return { price: Math.max(0, product.price - reduction), originalPrice: product.price, discounted: true, currency };
}
