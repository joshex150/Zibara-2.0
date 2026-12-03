'use client';

import { useParams } from 'next/navigation';
import { Link } from 'next-view-transitions';
import { ArrowLeft } from 'lucide-react';
import { useData, Product } from '@/context/DataContext';
import ProductCardMedia from '@/components/ProductCardMedia';
import ProductPrice from '@/components/ProductPrice';
import BrandLoader from '@/components/BrandLoader';
import ParallaxHero from '@/components/ParallaxHero';
import ParallaxImage from '@/components/ParallaxImage';
import AnimatedHeading from '@/components/AnimatedHeading';
import AnimatedText from '@/components/AnimatedText';
import Reveal from '@/components/Reveal';

export default function CollectionDetailPage() {
  const params = useParams();
  const { getCollection, collectionsLoading } = useData();
  const slug = typeof params.slug === 'string'
    ? params.slug
    : Array.isArray(params.slug)
      ? params.slug[0]
      : '';
  const collection = slug ? getCollection(slug) : undefined;
  const collectionProducts = Array.isArray(collection?.productIds)
    ? collection.productIds.filter((product): product is Product => typeof product === 'object' && product !== null && '_id' in product)
    : [];


  if (collectionsLoading && !collection) return <BrandLoader label="Collection" sublabel="ZIBARASTUDIO" tone="deep" variant="compact" />;

  if (!collection) {
    return (
      <div className="min-h-screen bg-zibara-black text-zibara-cream flex items-center justify-center scroll-mt-32">
        <div className="text-center">
          <p className="text-[10px] font-mono text-zibara-cream/60 tracking-widest uppercase mb-4">Collection not found</p>
          <Link href="/collections" className="text-[10px] font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors uppercase tracking-widest">
            Back to Collections
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream scroll-mt-32">
      {/* Hero Section */}
      <div className="relative w-full h-[60vh] md:h-[70vh] overflow-hidden">
        <ParallaxHero
          src={collection.coverImage}
          alt={collection.name}
          sublabel={`${collection.season} ${collection.year}`}
          tone="crimson"
          variant="hero"
          className="absolute inset-0"
          sizes="100vw"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent pointer-events-none" />
        
        {/* Back Button */}
        <Link
          href="/collections"
          className="absolute top-28 left-8 flex items-center gap-2 text-[9px] tracking-[0.35em] font-mono text-zibara-cream/60 uppercase hover:text-zibara-cream/90 transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back</span>
        </Link>

        {/* Collection Title */}
        <div className="absolute bottom-0 left-0 right-0 p-8 md:p-16">
          <div className="max-w-[1400px] mx-auto">
            <p className="text-[9px] tracking-[0.4em] font-mono text-zibara-cream/65 uppercase mb-3">{collection.season} {collection.year}</p>
            <AnimatedHeading
              tag="h1"
              className="font-display font-light text-[clamp(2rem,5vw,5rem)] uppercase leading-tight text-zibara-cream"
              style={{ fontFamily: 'var(--font-cormorant), serif' }}
            >
              {collection.name}
            </AnimatedHeading>
            {collection.description && (
              <AnimatedText
                delay={0.25}
                onScroll={false}
                className="text-[11px] font-mono text-zibara-cream/70 max-w-xl mt-3"
              >
                {collection.description}
              </AnimatedText>
            )}
          </div>
        </div>
      </div>

      {/* Write-up Section */}
      <div className="max-w-[1400px] mx-auto px-4 md:px-16 py-16 md:py-24">
        <div className="max-w-3xl mx-auto">
          <div>
            {collection.writeUp && (
              <p className="text-[11px] md:text-xs font-mono text-zibara-cream/65 leading-loose whitespace-pre-line">
                {collection.writeUp}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Collection Images */}
      {collection.images && collection.images.length > 0 && (
        <div className="max-w-[1400px] mx-auto px-4 md:px-16 pb-16 md:pb-24">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
            {collection.images.map((image, index) => (
              <div key={index} className="relative aspect-[3/4] bg-zibara-espresso overflow-hidden">
                <ParallaxImage
                  src={image}
                  alt={`${collection.name} — frame ${index + 1}`}
                  sublabel={`FRAME ${index + 1}`}
                  variant="default"
                  tone={index % 2 === 0 ? 'espresso' : 'deep'}
                  className="absolute inset-0"
                  sizes="(min-width: 768px) 50vw, 100vw"
                  speed={index % 2 ? 0.28 : 0.2}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Products from Collection */}
      <div className="max-w-[1400px] mx-auto px-4 md:px-16 pb-16 md:pb-24">
        <p className="text-[9px] tracking-[0.5em] font-mono text-zibara-cream/65 uppercase mb-8 pb-6 border-b border-zibara-cream/10">Pieces from this collection</p>

        {collectionProducts.length > 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
            {collectionProducts.map((product, index) => (
              <Reveal key={product._id} delay={(index % 4) * 90}>
                <Link
                  href={`/product/${product._id}`}
                  className="group block cursor-pointer [view-transition-name:none]"
                >
                  <ProductCardMedia
                    product={product}
                    sublabel={product.category || 'COLLECTION'}
                    variant="default"
                    tone="olive"
                    className="aspect-[3/4] mb-3"
                    sizes="(min-width: 768px) 25vw, 50vw"
                  />
                  <div className="space-y-1">
                    <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream/80">
                      {product.name}
                    </p>
                    <ProductPrice product={product} className="text-[11px] font-mono text-zibara-gold" />
                  </div>
                </Link>
              </Reveal>
            ))}
          </div>
        ) : (
          <div className="text-center py-12">
            <p className="text-[10px] font-mono text-zibara-cream/65 tracking-widest uppercase">No products in this collection yet</p>
          </div>
        )}
      </div>

      {/* Explore More */}
      <div className="max-w-[1400px] mx-auto px-4 md:px-16 pb-24">
        <div className="text-center border-t border-zibara-cream/10 pt-12">
          <Link
            href="/collections"
            className="inline-block px-10 py-3 border border-zibara-cream/35 text-[10px] uppercase tracking-[0.4em] font-mono text-zibara-cream/75 hover:bg-zibara-cream hover:text-zibara-black hover:border-zibara-cream transition-[background-color,color,border-color] duration-300"
          >
            More Collections
          </Link>
        </div>
      </div>

    </div>
  );
}
