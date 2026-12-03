import test from 'node:test';
import assert from 'node:assert/strict';
import { convertProductPrice, getActiveProductPrice, nairaRateFor, productPriceCurrency } from '../../lib/productPricing';
import { createCheckoutQuote, resolvePaystackCharge } from '../../lib/commerce';
import { productUpdateSchema } from '../../lib/schemas';
import { stubStore } from './helpers/quoteHarness';

const USD = { code: 'USD', rate: 1, decimalPlaces: 2, isActive: true };
const GBP = { code: 'GBP', rate: 0.79, decimalPlaces: 2, isActive: true };
// An awkward market rate, so any rounding through USD would show up in naira.
const NGN = { code: 'NGN', rate: 1537.25, decimalPlaces: 0, isActive: true };
const NGN_PRICED = { ...NGN, pricingRate: 1000 };

const product = (fields: Record<string, unknown>) => ({ images: ['x'], inStock: true, sizes: [], colors: [], ...fields });
const nairaDress = product({ _id: 'n1', name: 'Naira Dress', price: 150_000, priceCurrency: 'NGN' });
const nairaTop = product({ _id: 'n2', name: 'Naira Top', price: 45_500, priceCurrency: 'NGN', discount: { enabled: true, type: 'percentage', value: 10 } });
const nairaSkirt = product({ _id: 'n3', name: 'Naira Skirt', price: 30_000, priceCurrency: 'NGN', discount: { enabled: true, type: 'fixed', value: 5_000 } });
const nairaBag = product({ _id: 'n4', name: 'Naira Bag', price: 250_000, priceCurrency: 'NGN' });
// Stored before naira pricing existed: no priceCurrency at all.
const dollarDress = product({ _id: 'a1', name: 'Dollar Dress', price: 120 });
const products = [nairaDress, nairaTop, nairaSkirt, nairaBag, dollarDress];
const coupons = [{ _id: 'c1', code: 'TEN', type: 'percentage', value: 10, active: true, minimumSubtotal: 0, usedCount: 0, reservedCount: 0 }];

const quote = (currencies: any[], currency: string, items: { id: string; quantity: number }[], extra: { country?: string; couponCode?: string } = {}) => {
  stubStore({ products, currencies, coupons });
  return createCheckoutQuote({ items, currency, country: extra.country || 'Nigeria', couponCode: extra.couponCode, express: false }) as Promise<any>;
};

test('products without a price currency stay priced in USD', () => {
  assert.equal(productPriceCurrency({}), 'USD');
  assert.equal(productPriceCurrency({ priceCurrency: null }), 'USD');
  assert.equal(productPriceCurrency({ priceCurrency: 'NGN' }), 'NGN');
  assert.equal(getActiveProductPrice({ price: 10 }).currency, 'USD');
});

test('naira rates fall back from the pricing rate to the market rate', () => {
  assert.equal(nairaRateFor(NGN, NGN_PRICED), 1);
  assert.equal(nairaRateFor(USD, NGN_PRICED), 1000);
  assert.equal(nairaRateFor(USD, NGN), 1537.25);
  assert.equal(nairaRateFor(GBP, NGN_PRICED), 1000 / 0.79);
  assert.equal(nairaRateFor(USD, null), null);
});

test('display conversion leaves USD prices alone and prices naira at the naira rate', () => {
  const usd = { ...USD, nairaRate: 1000 };
  const ngn = { ...NGN, nairaRate: 1 };
  assert.equal(convertProductPrice(120, 'USD', ngn), 120 * 1537.25);
  assert.equal(convertProductPrice(150_000, 'NGN', ngn), 150_000);
  assert.equal(convertProductPrice(150_000, 'NGN', usd), 150);
  assert.ok(Number.isNaN(convertProductPrice(150_000, 'NGN', { ...USD, nairaRate: null })));
});

test('product updates never default the price currency', () => {
  assert.equal('priceCurrency' in productUpdateSchema.parse({ name: 'Renamed' }), false);
});

test('a customer paying in naira is charged the naira price exactly', async () => {
  const result = await quote([USD, NGN_PRICED], 'NGN', [{ id: 'n1', quantity: 2 }], { couponCode: 'TEN' });
  assert.equal(result.items[0].chargedUnitPrice, 150_000);
  assert.equal(result.subtotal, 300_000);
  assert.equal(result.couponDiscount, 30_000);
  assert.equal(result.shipping, 15_373); // $10 at the market rate
  assert.equal(result.total, 300_000 - 30_000 + 15_373);
});

test('other currencies pay the naira price at the naira pricing rate', async () => {
  const usd = await quote([USD, NGN_PRICED], 'USD', [{ id: 'n1', quantity: 1 }], { country: 'United States' });
  assert.equal(usd.items[0].chargedUnitPrice, 150);
  assert.equal(usd.total, 210);

  const gbp = await quote([USD, GBP, NGN_PRICED], 'GBP', [{ id: 'n1', quantity: 1 }], { country: 'United Kingdom' });
  assert.equal(gbp.items[0].chargedUnitPrice, 118.5);
  assert.equal(gbp.baseTotal, 210);

  const market = await quote([USD, { ...NGN, rate: 1500 }], 'USD', [{ id: 'n1', quantity: 1 }], { country: 'United States' });
  assert.equal(market.items[0].chargedUnitPrice, 100);
});

test('Paystack charges the marked-up dollar total in naira at the market rate', async () => {
  const usd = await quote([USD, NGN_PRICED], 'USD', [{ id: 'n1', quantity: 1 }], { country: 'United States' });
  stubStore({ products, currencies: [USD, NGN_PRICED] });
  const charge = await resolvePaystackCharge(usd, { paystackSettlementCurrency: 'NGN' });
  assert.deepEqual(charge, { currency: 'NGN', amount: 322_823, digits: 0 }); // $210 × 1,537.25
});

test('the naira pricing rate never touches USD-priced products', async () => {
  const result = await quote([USD, NGN_PRICED], 'NGN', [{ id: 'n1', quantity: 1 }, { id: 'a1', quantity: 1 }]);
  assert.deepEqual(result.items.map((item: any) => item.chargedUnitPrice), [150_000, 184_470]);
  assert.equal(result.subtotal, 334_470);
});

test('naira discounts are taken in the checkout currency', async () => {
  const ngn = await quote([USD, NGN_PRICED], 'NGN', [{ id: 'n2', quantity: 1 }, { id: 'n3', quantity: 3 }]);
  assert.deepEqual(ngn.items.map((item: any) => [item.chargedDiscount, item.discountLabel]), [[4_550, '10% off'], [15_000, '₦5,000 off']]);
  assert.equal(ngn.productDiscount, 19_550);
  assert.equal(ngn.total, 135_500 - 19_550 + 15_373);

  const usd = await quote([USD, NGN_PRICED], 'USD', [{ id: 'n3', quantity: 1 }], { country: 'United States' });
  assert.deepEqual([usd.items[0].chargedDiscount, usd.items[0].discountLabel], [5, '$5.00 off']);
});

test('a naira cart at the free-shipping threshold ships free', async () => {
  const result = await quote([USD, { ...NGN, rate: 1500 }], 'NGN', [{ id: 'n4', quantity: 1 }, { id: 'n4', quantity: 2 }]);
  assert.equal(result.subtotal, 750_000);
  assert.equal(result.shipping, 0);
});

test('naira products cannot be quoted without an NGN rate to convert with', async () => {
  await assert.rejects(quote([USD], 'USD', [{ id: 'n1', quantity: 1 }], { country: 'United States' }), /cannot be priced in USD/);
  const inactive = await quote([USD, { ...NGN, rate: 1500, pricingRate: 1200, isActive: false }], 'USD', [{ id: 'n1', quantity: 1 }], { country: 'United States' });
  assert.equal(inactive.items[0].chargedUnitPrice, 125);
});

test('USD-priced carts quote exactly as they did before naira pricing', async () => {
  // Expected values were produced by the checkout before naira pricing existed.
  stubStore({
    products: [
      product({ _id: 'u1', name: 'Rose Dress', price: 120, sizes: ['S', 'M'] }),
      product({ _id: 'u2', name: 'Boho Top', price: 33.33, discount: { enabled: true, type: 'percentage', value: 15 } }),
      product({ _id: 'u3', name: 'Wrap Skirt', price: 10.99, discount: { enabled: true, type: 'fixed', value: 2.5 } }),
    ],
    currencies: [USD, NGN_PRICED],
    coupons,
  });
  const result: any = await createCheckoutQuote({
    items: [{ id: 'u1', quantity: 2, size: 'S' }, { id: 'u2', quantity: 3 }, { id: 'u3', quantity: 1 }],
    currency: 'NGN', country: 'Nigeria', couponCode: 'TEN', express: false,
  });
  assert.deepEqual(
    [result.subtotal, result.productDiscount, result.couponDiscount, result.shipping, result.total, result.baseTotal],
    [539_544, 26_902, 36_894, 15_373, 491_121, 319.48],
  );
});
