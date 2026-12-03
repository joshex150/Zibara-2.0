import { unstable_cache } from 'next/cache';
import connectDB from '@/lib/mongodb';
import Product from '@/models/Product';
import Collection from '@/models/Collection';
import Category from '@/models/Category';
import SiteContent from '@/models/SiteContent';
import SizeGuide from '@/models/SizeGuide';
import { ensureSiteContentRegistry } from '@/lib/siteContentRegistry';
import { getPublicCurrencyRates } from '@/lib/currencyRates';
import { getCommerceConfig } from '@/lib/commerce';

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export const getInitialPublicData = unstable_cache(async () => {
  await connectDB();
  await ensureSiteContentRegistry();
  const [products, collections, categories, siteContent, sizeGuide, currencies, commerceConfig] = await Promise.all([
    Product.find({}).sort({ createdAt: -1 }).lean(),
    Collection.find({ published: true }).populate('productIds').sort({ createdAt: -1 }).lean(),
    Category.find({ isActive: true }).sort({ order: 1, name: 1 }).lean(),
    SiteContent.find({}).sort({ section: 1, key: 1 }).lean(),
    SizeGuide.findOne({}).lean(),
    getPublicCurrencyRates(),
    getCommerceConfig(),
  ]);
  // Only what the storefront shows; gateway and admin settings stay private.
  const commerce = commerceConfig ? {
    expressEnabled: Boolean(commerceConfig.expressEnabled),
    expressFeePerUnit: Number(commerceConfig.expressFeePerUnit) || 0,
    standardProductionMessage: String(commerceConfig.standardProductionMessage || ''),
    expressProductionMessage: String(commerceConfig.expressProductionMessage || ''),
    nigeriaShippingFee: Number(commerceConfig.nigeriaShippingFee) || 0,
    internationalShippingFee: Number(commerceConfig.internationalShippingFee) || 0,
    nigeriaFreeShippingThreshold: Number(commerceConfig.nigeriaFreeShippingThreshold) || 0,
    internationalFreeShippingThreshold: Number(commerceConfig.internationalFreeShippingThreshold) || 0,
  } : null;
  return plain({ products, collections, categories, siteContent, sizeGuide, currencies, commerce });
}, ['initial-public-data-v3'], {
  revalidate: 300,
  tags: ['products', 'collections', 'categories', 'site-content', 'size-guide', 'currency-rates', 'commerce-config'],
});
