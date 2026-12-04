import type { Metadata } from 'next';
import { getInitialPublicData } from '@/lib/publicData';
import { absoluteUrl, BRAND_ICON, getCloudinaryOgImage, SITE_NAME, SITE_URL } from '@/lib/seo';

// Cached like product pages (see app/product/[id]/layout.tsx), so links to a
// collection prefetch in full and open without a loading flash.
export const revalidate = 3600;
export async function generateStaticParams() { return []; }

type CachedCollection = {
  name: string;
  slug: string;
  description?: string;
  season?: string;
  coverImage?: string;
};

async function findCollection(slug: string): Promise<CachedCollection | null> {
  if (!/^[a-z0-9-]{1,200}$/.test(slug)) return null;
  try {
    const { collections = [] } = await getInitialPublicData();
    return (collections as unknown as CachedCollection[]).find((item) => item.slug === slug) || null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const collection = await findCollection(slug);
  if (!collection) {
    return {
      title: 'Collection Not Found',
      description: 'The collection you are looking for does not exist.',
      robots: { index: false, follow: false },
    };
  }

  const url = absoluteUrl(`/collections/${slug}`);
  const image = getCloudinaryOgImage(absoluteUrl(collection.coverImage || BRAND_ICON));
  const title = `${collection.name} Collection`;
  const description = String(collection.description || `Explore the ${collection.name} collection from ZIBARASTUDIO.`).slice(0, 160);

  return {
    title,
    description,
    keywords: [collection.name, collection.season || '', 'ZIBARASTUDIO', 'Afro-futurism', 'luxury fashion', 'editorial fashion'].filter(Boolean),
    openGraph: {
      type: 'website',
      url,
      title,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: title }],
      siteName: SITE_NAME,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
    alternates: { canonical: url },
  };
}

export default async function CollectionLayout({
  params,
  children,
}: {
  params: Promise<{ slug: string }>;
  children: React.ReactNode;
}) {
  const { slug } = await params;
  const collection = await findCollection(slug);
  const collectionJsonLd = collection ? {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: `${collection.name} Collection`,
    description: collection.description,
    url: absoluteUrl(`/collections/${slug}`),
    image: absoluteUrl(collection.coverImage || BRAND_ICON),
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
  } : null;

  return (
    <>
      {collectionJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(collectionJsonLd) }}
        />
      )}
      {children}
    </>
  );
}
