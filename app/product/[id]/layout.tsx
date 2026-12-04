import type { Metadata } from 'next';
import { isValidObjectId } from 'mongoose';
import { getInitialPublicData } from '@/lib/publicData';
import { getActiveProductPrice } from '@/lib/productPricing';
import { absoluteUrl, BRAND_ICON, getCloudinaryOgImage, SITE_NAME } from '@/lib/seo';

// Product pages are cached like the rest of the storefront (rendered on first
// visit, then refreshed with the product data), so links to them prefetch in
// full and open instantly instead of flashing the route loader while the
// server renders. Admin product edits revalidate them through the shared
// public-data cache.
// Every admin save clears these pages at once, so the timed refresh is only a
// backstop: an hour keeps crawlers from re-rendering every product all day.
export const revalidate = 3600;
export async function generateStaticParams() { return []; }

type CachedProduct = {
  _id: string;
  name: string;
  description?: string;
  category?: string;
  images?: string[];
  price: number;
  priceCurrency?: string;
  discount?: Parameters<typeof getActiveProductPrice>[0]['discount'];
  inStock?: boolean;
};

async function findProduct(id: string): Promise<CachedProduct | null> {
  if (!isValidObjectId(id)) return null;
  try {
    const { products = [] } = await getInitialPublicData();
    return (products as unknown as CachedProduct[]).find((item) => String(item._id) === id) || null;
  } catch {
    return null;
  }
}

function shareImage(product: CachedProduct) {
  return getCloudinaryOgImage(absoluteUrl(product.images?.[0] || BRAND_ICON));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const product = await findProduct(id);
  if (!product) {
    return {
      title: 'Product Not Found',
      description: 'The product you are looking for does not exist.',
      robots: { index: false, follow: false },
    };
  }

  const productUrl = absoluteUrl(`/product/${id}`);
  const image = shareImage(product);
  const description = String(
    product.description || `Shop ${product.name} from ZIBARASTUDIO. Afro-futurist luxury fashion for nights that matter.`,
  ).slice(0, 160);

  return {
    title: product.name,
    description,
    keywords: [product.name, product.category || '', 'ZIBARASTUDIO', 'Afro-futurism', 'luxury fashion', 'Lagos fashion'].filter(Boolean),
    openGraph: {
      type: 'website',
      url: productUrl,
      title: product.name,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: product.name }],
      siteName: SITE_NAME,
    },
    twitter: {
      card: 'summary_large_image',
      title: product.name,
      description,
      images: [image],
    },
    alternates: { canonical: productUrl },
    other: { 'product:availability': product.inStock === false ? 'out of stock' : 'in stock' },
  };
}

export default async function ProductLayout({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}) {
  const { id } = await params;
  const product = await findProduct(id);
  const pricing = product ? getActiveProductPrice(product) : null;
  const productJsonLd = product && pricing ? {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    image: shareImage(product),
    brand: { '@type': 'Brand', name: SITE_NAME },
    category: product.category,
    offers: {
      '@type': 'Offer',
      url: absoluteUrl(`/product/${id}`),
      priceCurrency: pricing.currency,
      price: pricing.price,
      availability: product.inStock === false
        ? 'https://schema.org/OutOfStock'
        : 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
    },
  } : null;

  return (
    <>
      {productJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }}
        />
      )}
      {children}
    </>
  );
}
