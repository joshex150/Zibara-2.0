import Product from '../../../models/Product';
import CurrencyRate from '../../../models/CurrencyRate';
import CommerceConfig from '../../../models/CommerceConfig';
import Coupon from '../../../models/Coupon';
import CheckoutQuote from '../../../models/CheckoutQuote';

export type StoreState = {
  products: any[];
  currencies: any[];
  config?: Record<string, unknown>;
  coupons?: any[];
};

const baseConfig = {
  nigeriaShippingFee: 10,
  internationalShippingFee: 60,
  nigeriaFreeShippingThreshold: 500,
  internationalFreeShippingThreshold: 0,
  expressEnabled: true,
  expressFeePerUnit: 10,
  standardProductionMessage: 'Standard production time applies.',
  expressProductionMessage: 'Express production time applies.',
  quoteLifetimeMinutes: 15,
};

// Mongoose queries are thenables that also expose .lean(); the quote code
// uses both forms, so the stub has to as well.
function query<T>(value: T) {
  return {
    lean: () => Promise.resolve(value),
    select: () => query(value),
    then: (resolve: (value: T) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(value).then(resolve, reject),
  };
}

const matches = (doc: any, filter: Record<string, any>) => Object.entries(filter).every(([key, expected]) => {
  if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.map(String).includes(String(doc[key]));
  return doc[key] === expected;
});

/** Points the models the checkout quote reads at an in-memory store. */
export function stubStore(state: StoreState) {
  (Product as any).find = (filter: Record<string, any> = {}) => query(state.products.filter((doc) => matches(doc, filter)));
  (CurrencyRate as any).findOne = (filter: Record<string, any> = {}) => query(state.currencies.find((doc) => matches(doc, filter)) ?? null);
  (CommerceConfig as any).findOneAndUpdate = () => query({ ...baseConfig, ...state.config });
  (Coupon as any).findOne = (filter: Record<string, any> = {}) => query((state.coupons || []).find((doc) => matches(doc, filter)) ?? null);
  (CheckoutQuote as any).create = async (doc: Record<string, unknown>) => ({ _id: 'quote', ...doc });
}
