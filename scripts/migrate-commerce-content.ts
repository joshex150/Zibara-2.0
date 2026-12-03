import mongoose from 'mongoose';
import './load-env';
import connectDB from '../lib/mongodb';
import CurrencyRate from '../models/CurrencyRate';
import { getCurrencyDigits } from '../lib/money';
import { ensureSiteContentRegistry } from '../lib/siteContentRegistry';
import { getCommerceConfig } from '../lib/commerce';
import CheckoutQuote from '../models/CheckoutQuote';
import SiteContent from '../models/SiteContent';

async function migrate() {
  await connectDB();
  const currencies: any[] = await CurrencyRate.find().sort({ code: 1 });
  for (const currency of currencies) {
    if (currency.code === 'USD') currency.rate = 1;
    if (currency.decimalPlaces == null) currency.decimalPlaces = currency.code === 'NGN' ? 0 : getCurrencyDigits(currency.code);
    await currency.save();
  }
  if (!currencies.some(currency => currency.isDefault)) {
    const defaultCurrency = currencies.find(currency => currency.code === 'USD' && currency.isActive) || currencies.find(currency => currency.isActive);
    if (defaultCurrency) { defaultCurrency.isDefault = true; await defaultCurrency.save(); }
  }
  await ensureSiteContentRegistry();
  await SiteContent.updateOne(
    { key: 'contact_faq_4_answer', value: 'We accept bank transfers, card payments, and mobile money (Paystack, Flutterwave). Payment details will be provided at checkout.' },
    { $set: { value: 'We accept the card, bank transfer, USSD, and other payment methods Flutterwave makes available for your selected currency.', updatedAt: new Date() } },
  );
  await getCommerceConfig();
  const quoteIndexes = await CheckoutQuote.collection.indexes();
  const unsafeExpiry = quoteIndexes.find((index) => index.name === 'expiresAt_1' && index.expireAfterSeconds !== undefined);
  if (unsafeExpiry?.name) await CheckoutQuote.collection.dropIndex(unsafeExpiry.name);
  await CheckoutQuote.updateMany({ purgeAt: { $exists: false } }, { $set: { purgeAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) } });
  await CheckoutQuote.collection.createIndex({ expiresAt: 1 });
  await CheckoutQuote.collection.createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
  console.log('Commerce and Site Content defaults upserted without replacing existing values.');
  await mongoose.disconnect();
}
migrate().catch((error) => { console.error(error); process.exit(1); });
