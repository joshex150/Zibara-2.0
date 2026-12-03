import CurrencyRate from '@/models/CurrencyRate';
import { nairaRateFor } from '@/lib/productPricing';

/**
 * The currencies customers can shop in. Each carries `nairaRate`, the naira
 * per unit it converts naira-priced products with, resolved here from the NGN
 * currency (whether or not NGN is itself offered) so the storefront shows the
 * same naira conversions checkout charges.
 */
export async function getPublicCurrencyRates() {
  const rates: any[] = await CurrencyRate.find({ $or: [{ isActive: true }, { code: 'NGN' }] }).sort({ code: 1 }).lean();
  const naira = rates.find((rate) => rate.code === 'NGN');
  return rates.filter((rate) => rate.isActive).map((rate) => ({
    code: rate.code,
    name: rate.name,
    symbol: rate.symbol,
    rate: rate.rate,
    isDefault: rate.isDefault,
    decimalPlaces: rate.decimalPlaces,
    nairaRate: nairaRateFor(rate, naira),
  }));
}
