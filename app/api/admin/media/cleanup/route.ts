import { NextRequest } from 'next/server';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import Product from '@/models/Product';
import Collection from '@/models/Collection';
import Category from '@/models/Category';
import SiteContent from '@/models/SiteContent';
import CustomOrder from '@/models/CustomOrder';
import Order from '@/models/Order';
import CheckoutQuote from '@/models/CheckoutQuote';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, parseJson, success } from '@/lib/api';
import { enforceRateLimit } from '@/lib/rateLimit';
import { deleteCloudinaryResources, extractCloudinaryPublicId, listCloudinaryResources } from '@/lib/cloudinaryAdmin';
import { logger } from '@/lib/logger';

const cleanupSchema = z.object({ dryRun: z.boolean().default(true) });

// Uploads newer than this are never touched — they may belong to an admin
// form or custom-order draft that has not been saved yet.
const GRACE_PERIOD_MS = 24 * 60 * 60 * 1000;

async function collectReferencedPublicIds(): Promise<Set<string>> {
  const [products, collections, categories, siteContent, customOrders, orders, quotes] = await Promise.all([
    Product.find({}).select('images').lean(),
    Collection.find({}).select('coverImage images').lean(),
    Category.find({}).select('image').lean(),
    SiteContent.find({}).select('value').lean(),
    CustomOrder.find({}).select('referenceImages referenceImage').lean(),
    Order.find({}).select('items.image').lean(),
    CheckoutQuote.find({}).select('items.image').lean(),
  ]);
  // Serializing everything and pattern-matching URLs catches images embedded
  // anywhere — including inside rich site-content JSON values.
  const serialized = JSON.stringify([products, collections, categories, siteContent, customOrders, orders, quotes]);
  const referenced = new Set<string>();
  for (const url of serialized.match(/https:\/\/res\.cloudinary\.com\/[^"\\\s]+/g) ?? []) {
    const publicId = extractCloudinaryPublicId(url);
    if (publicId) referenced.add(publicId);
  }
  return referenced;
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await enforceRateLimit(request, 'admin-media-cleanup', 12, 10 * 60_000);
    const { dryRun } = await parseJson(request, cleanupSchema);
    await connectDB();

    const [referenced, resources] = await Promise.all([
      collectReferencedPublicIds(),
      listCloudinaryResources('zibara'),
    ]);

    const cutoff = Date.now() - GRACE_PERIOD_MS;
    const unused = resources.filter((resource) =>
      !referenced.has(resource.public_id) && new Date(resource.created_at).getTime() < cutoff);
    const recentSkipped = resources.filter((resource) =>
      !referenced.has(resource.public_id) && new Date(resource.created_at).getTime() >= cutoff).length;
    const unusedBytes = unused.reduce((total, resource) => total + (resource.bytes || 0), 0);

    let deletedCount = 0;
    if (!dryRun && unused.length) {
      deletedCount = await deleteCloudinaryResources(unused.map((resource) => resource.public_id));
      logger.info('admin.media_cleanup', { deletedCount, unusedBytes });
    }

    return success({
      dryRun,
      scanned: resources.length,
      referenced: referenced.size,
      unusedCount: unused.length,
      unusedBytes,
      recentSkipped,
      deletedCount,
      unused: unused.slice(0, 200).map((resource) => ({
        publicId: resource.public_id,
        url: resource.secure_url,
        bytes: resource.bytes,
        createdAt: resource.created_at,
      })),
    });
  } catch (error) {
    return handleApiError(error, 'admin.media_cleanup_failed');
  }
}
