import mongoose from 'mongoose';
import './load-env';
import connectDB from '../lib/mongodb';
import SiteContent from '../models/SiteContent';
import { SITE_CONTENT_REGISTRY, ensureSiteContentRegistry } from '../lib/siteContentRegistry';

// Seeds every editable site-content block. Non-destructive by default: missing
// blocks are added and edited values are kept. `--force` resets every block to
// its default copy.
async function seedSiteContent() {
  await connectDB();
  if (process.argv.includes('--force')) {
    await SiteContent.deleteMany({ key: { $in: SITE_CONTENT_REGISTRY.map((entry) => entry.key) } });
    console.log('Reset site content to defaults.');
  }
  await ensureSiteContentRegistry();
  const count = await SiteContent.countDocuments();
  console.log(`Site content ready: ${count} blocks (${SITE_CONTENT_REGISTRY.length} in the registry).`);
  await mongoose.disconnect();
}

seedSiteContent().catch(async (error) => {
  console.error('Error seeding site content:', error);
  await mongoose.disconnect();
  process.exit(1);
});
