'use client';

import React from 'react';
import { Link } from 'next-view-transitions';
import { useData } from '@/context/DataContext';
import AnimatedHeading from '@/components/AnimatedHeading';
import ProductCardMedia from '@/components/ProductCardMedia';
import ProductPrice from '@/components/ProductPrice';
import PageLoadingState from '@/components/PageLoadingState';
import Reveal from '@/components/Reveal';

export default function CategoryPage() {
  const { products, productsLoading, categories, categoriesLoading } = useData();

  const groupedProducts = categories
    .filter(cat => cat.isActive)
    .map(category => ({
      category,
      products: products.filter(p => p.category === category.name),
    }))
    .filter(group => group.products.length > 0);

  if (productsLoading || categoriesLoading) return <PageLoadingState label="Loading categories" />;

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      <div className="max-w-[1400px] mx-auto px-6 md:px-8">

        {/* Header */}
        <div className="mb-16 border-b border-zibara-cream/5 pb-10">
          <AnimatedHeading
            tag="h1"
            className="font-display font-light text-[clamp(3rem,9vw,8rem)] leading-none tracking-tight uppercase text-zibara-cream"
            style={{ fontFamily: 'var(--font-cormorant), serif' } as React.CSSProperties}
          >
            Categories
          </AnimatedHeading>
          <p className="mt-4 text-[10px] tracking-[0.4em] font-mono text-zibara-cream/65 uppercase">
            Every silhouette, indexed.
          </p>
        </div>

        {/* Empty state */}
        {groupedProducts.length === 0 && (
          <div className="flex flex-col items-center justify-center py-32 gap-4">
            <p className="text-[11px] font-mono text-zibara-cream/75 tracking-widest uppercase">No categories yet</p>
            <Link href="/shop" className="text-[10px] font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors uppercase border-b border-current pb-0.5">
              Browse all pieces →
            </Link>
          </div>
        )}

        {/* Categories */}
        {groupedProducts.map(({ category, products: catProducts }) => (
          <section key={category._id} id={category.slug} className="mb-20 scroll-mt-24">
            <div className="flex items-baseline justify-between mb-8 border-b border-zibara-cream/5 pb-4">
              <AnimatedHeading
                tag="h2"
                onScroll
                className="font-display font-light text-[clamp(1.5rem,3vw,2.5rem)] uppercase text-zibara-cream"
                style={{ fontFamily: 'var(--font-cormorant), serif' } as React.CSSProperties}
              >
                {category.name}
              </AnimatedHeading>
              <span className="text-[9px] tracking-widest font-mono text-zibara-cream/65 uppercase">
                {catProducts.length} piece{catProducts.length !== 1 ? 's' : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-5">
              {catProducts.map((product, i) => (
                <Reveal key={product._id} delay={(i % 4) * 90}>
                  <Link href={`/product/${product._id}`} className="group block">
                    <ProductCardMedia
                      product={product}
                      sublabel={category.name}
                      variant="default"
                      tone={i % 2 === 0 ? 'olive' : 'espresso'}
                      className="aspect-[3/4] mb-3"
                      sizes="(min-width: 768px) 25vw, 50vw"
                      showNew={i === 0}
                    />
                    <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream/80 mb-0.5">{product.name}</p>
                    <ProductPrice product={product} className="text-[11px] font-mono text-zibara-cream" />
                  </Link>
                </Reveal>
              ))}
            </div>
          </section>
        ))}

        <div className="pb-16" />
      </div>
    </div>
  );
}
