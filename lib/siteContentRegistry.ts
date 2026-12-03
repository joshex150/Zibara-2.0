import SiteContent from '@/models/SiteContent';
import { SITE_CONTENT_DEFAULTS, LEGACY_IMAGE_KEYS } from '@/lib/siteContentDefaults';
import {
  PRIVACY_POLICY_LINES, PRIVACY_POLICY_SUBTITLE, PRIVACY_POLICY_TITLE,
  RETURNS_POLICY_LINES, RETURNS_POLICY_TITLE,
  SHIPPING_POLICY_LINES, SHIPPING_POLICY_TITLE,
  TERMS_LINES, TERMS_SUBTITLE, TERMS_TITLE,
} from '@/lib/policyContent';

export type SiteContentDefinition = { key: string; type: 'text' | 'image' | 'richtext' | 'array'; value: unknown; section: string; description: string };
const footerLinks = {
  shop: [{ href: '/shop', label: 'All Pieces' }, { href: '/collections', label: 'Collections' }, { href: '/categories', label: 'Categories' }, { href: '/custom-order', label: 'Custom Order' }],
  about: [{ href: '/about', label: 'About Zibara' }, { href: '/size-guide', label: 'Size Guide' }, { href: '/shipping', label: 'Shipping' }, { href: '/returns', label: 'Returns' }, { href: '/order-tracking', label: 'Track Order' }, { href: '/contact', label: 'Contact' }],
  help: [{ href: '/privacy', label: 'Privacy' }, { href: '/terms', label: 'Terms' }, { href: '/admin/login', label: 'Owner' }],
};

const CORE_REGISTRY: SiteContentDefinition[] = [
  { key: 'display_museum_frames', type: 'text', value: 'noir', section: 'display', description: 'Frame style for product imagery: "off" or a style from lib/frameStyles.ts. Chosen in the Presentation panel at the top of Site Content.' },
  { key: 'seo_default_title', type: 'text', value: 'ZIBARASTUDIO - For Nights That Matter', section: 'seo', description: 'Default browser and search title' },
  { key: 'seo_default_description', type: 'richtext', value: 'Afro-futurist fashion for the woman who arrives composed. Silhouette over decoration. Form over noise.', section: 'seo', description: 'Default search description' },
  { key: 'default_product_details', type: 'array', value: ['Finished by hand in our studio', 'Made to order', 'Cut for a considered silhouette'], section: 'products', description: 'Default product details, one entry per line' },
  { key: 'default_care_instructions', type: 'array', value: ['Dry clean recommended', 'Do not bleach', 'Do not tumble dry', 'Store on a padded hanger, away from sunlight'], section: 'products', description: 'Default care instructions, one entry per line' },
  { key: 'product_shipping_note', type: 'text', value: 'Shipping is calculated from your delivery country at checkout.', section: 'products', description: 'Product page shipping note' },
  { key: 'footer_shop_heading', type: 'text', value: 'Collection', section: 'footer', description: 'Shop links heading' },
  { key: 'footer_about_heading', type: 'text', value: 'Info', section: 'footer', description: 'About links heading' },
  { key: 'footer_marquee', type: 'text', value: 'FOR NIGHTS THAT MATTER · FOR THE WOMAN WHO ARRIVES COMPOSED · ELEGANCE BEFORE THE WORLD SEES YOU · ', section: 'footer', description: 'Scrolling marquee line above the footer (not on the home page)' },
  { key: 'footer_brand_formula', type: 'text', value: '(African Influence) + (Future Thinking) + (Intentional Design) − (Noise)', section: 'footer', description: 'Brand line under the footer wordmark' },
  { key: 'footer_connect_heading', type: 'text', value: 'Newsletter', section: 'footer', description: 'Newsletter heading' },
  { key: 'footer_links', type: 'array', value: footerLinks, section: 'footer', description: 'Footer link groups as JSON' },
  { key: 'footer_newsletter_copy', type: 'richtext', value: 'First access to new collections and private events.', section: 'footer', description: 'Newsletter description' },
  { key: 'footer_newsletter_placeholder', type: 'text', value: 'your@email.com', section: 'footer', description: 'Newsletter email placeholder' },
  { key: 'footer_newsletter_button', type: 'text', value: 'Subscribe', section: 'footer', description: 'Newsletter button' },
  { key: 'footer_newsletter_success', type: 'text', value: "You're in. If you're new here, check your inbox to confirm.", section: 'footer', description: 'Shown after a newsletter signup' },
  { key: 'footer_newsletter_privacy', type: 'text', value: 'You can unsubscribe at any time.', section: 'footer', description: 'Small note under the newsletter form' },
  { key: 'footer_currency_label', type: 'text', value: 'Currency', section: 'footer', description: 'Currency selector label' },
  { key: 'footer_copyright', type: 'text', value: '© 2026 ZIBARASTUDIO. All rights reserved.', section: 'footer', description: 'Copyright line' },
  { key: 'shipping_policy_title', type: 'text', value: SHIPPING_POLICY_TITLE, section: 'policies', description: 'Shipping policy page title' },
  { key: 'shipping_policy_sections', type: 'array', value: SHIPPING_POLICY_LINES, section: 'policies', description: 'Shipping policy copy. One line per entry; "## " starts a section, "• " makes a bullet, "> " makes a highlighted note, **bold** works inline. {nigeria_shipping_fee}, {nigeria_free_shipping} and {international_shipping_fee} insert live rates.' },
  { key: 'returns_policy_title', type: 'text', value: RETURNS_POLICY_TITLE, section: 'policies', description: 'Returns policy page title' },
  { key: 'returns_policy_sections', type: 'array', value: RETURNS_POLICY_LINES, section: 'policies', description: 'Returns policy copy. One line per entry; "## " starts a section, "### " makes a sub-heading, "• " makes a bullet, **bold** works inline.' },
  { key: 'privacy_policy_title', type: 'text', value: PRIVACY_POLICY_TITLE, section: 'policies', description: 'Privacy policy page title' },
  { key: 'privacy_policy_subtitle', type: 'text', value: PRIVACY_POLICY_SUBTITLE, section: 'policies', description: 'Privacy policy "Last Updated" line' },
  { key: 'privacy_policy_sections', type: 'array', value: PRIVACY_POLICY_LINES, section: 'policies', description: 'Privacy policy copy. One line per entry; "## " starts a section, "### " makes a sub-heading, "• " makes a bullet, **bold** works inline.' },
  { key: 'terms_title', type: 'text', value: TERMS_TITLE, section: 'policies', description: 'Terms of service page title' },
  { key: 'terms_subtitle', type: 'text', value: TERMS_SUBTITLE, section: 'policies', description: 'Terms of service "Last Updated" line' },
  { key: 'terms_sections', type: 'array', value: TERMS_LINES, section: 'policies', description: 'Terms of service copy. One line per entry; "## " starts a section, "• " makes a bullet, **bold** works inline.' },
];

// Every editable block on the site: the storefront pages' content (header,
// home, about, contact, custom order) plus SEO, footer, product and policy
// copy. Adding an entry here makes it appear in Admin → Site Content.
export const SITE_CONTENT_REGISTRY: SiteContentDefinition[] = [
  ...(SITE_CONTENT_DEFAULTS as SiteContentDefinition[]),
  ...CORE_REGISTRY.filter((entry) => !SITE_CONTENT_DEFAULTS.some((item) => item.key === entry.key)),
];

/** Inserts missing blocks without ever replacing an edited value. */
export async function ensureSiteContentRegistry() {
  if (!SITE_CONTENT_REGISTRY.length) return;
  await SiteContent.bulkWrite(SITE_CONTENT_REGISTRY.map((entry) => ({
    updateOne: { filter: { key: entry.key }, update: { $setOnInsert: entry }, upsert: true },
  })), { ordered: false });
  // Drop legacy duplicate image slots, but never one that holds a real upload.
  await SiteContent.deleteMany({
    key: { $in: LEGACY_IMAGE_KEYS },
    $or: [{ value: '' }, { value: null }, { value: { $exists: false } }, { value: { $regex: '^zibara://' } }],
  });
}
