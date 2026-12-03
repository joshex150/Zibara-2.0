"use client";

import React, { useEffect, useRef, useState } from "react";
import { Link } from "next-view-transitions";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useData } from "@/context/DataContext";
import Preloader, { PRELOADER_REVEAL_S } from "@/components/Preloader";
import AnimatedHeading from "@/components/AnimatedHeading";
import AnimatedText from "@/components/AnimatedText";
import ParallaxImage from "@/components/ParallaxImage";
import ParallaxHero from "@/components/ParallaxHero";
import ProductCardMedia from "@/components/ProductCardMedia";
import ProductImage from "@/components/ProductImage";
import ProductPrice from "@/components/ProductPrice";
import Reveal from "@/components/Reveal";

gsap.registerPlugin(ScrollTrigger);

// The intro plays once per full page load. Back-navigation remounts the home
// page; replaying it there would read as a stall.
let hasPlayedHomeIntro = false;

export default function Home() {
  const {
    products,
    productsLoading,
    siteContentLoading,
    categories,
    categoriesLoading,
    collections,
    getContentValue,
  } = useData();
  const [preloaderDone, setPreloaderDone] = useState(() => hasPlayedHomeIntro);
  // The page shows beneath the preloader as the overlay starts to fade.
  const [pageVisible, setPageVisible] = useState(() => hasPlayedHomeIntro);
  // Hero copy reveals as the preloader hands over, not hidden behind it.
  const [introDelay] = useState(() => (hasPlayedHomeIntro ? 0 : PRELOADER_REVEAL_S));
  const heroRef = useRef<HTMLElement>(null);

  // Returns the first real uploaded image among the given content keys,
  // skipping empty values and branded `zibara://` / placeholder stubs. This
  // tolerates legacy/alternate key names so admin uploads always show.
  const pickImage = (...keys: string[]): string => {
    for (const key of keys) {
      const v = getContentValue(key, '');
      if (
        typeof v === 'string' &&
        v.trim() &&
        !v.startsWith('zibara://') &&
        !v.includes('placehold.co')
      ) {
        return v;
      }
    }
    return '';
  };

  const handlePreloaderReveal = () => {
    hasPlayedHomeIntro = true;
    setPageVisible(true);
  };

  const handlePreloaderComplete = () => {
    hasPlayedHomeIntro = true;
    setPageVisible(true);
    setPreloaderDone(true);
  };

  const isLoading = productsLoading || siteContentLoading || categoriesLoading;

  useEffect(() => {
    if (isLoading || !preloaderDone) return;
    const id = window.setTimeout(() => ScrollTrigger.refresh(), 50);
    return () => window.clearTimeout(id);
  }, [isLoading, preloaderDone]);

  // Lock the hero to the real visible viewport height. The `h-screen`
  // (100dvh) class is only an SSR fallback: `dvh` is recalculated every time
  // the mobile address bar shows/hides, which under-measures on first paint
  // and reflows the page mid-scroll. We measure window.innerHeight once and
  // only re-measure on a true width/orientation change, so the hero fills the
  // screen and stays stable while scrolling.
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;

    const apply = () => {
      hero.style.height = `${window.innerHeight}px`;
    };
    apply();

    let lastWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      apply();
    };
    const onOrientation = () => window.setTimeout(apply, 250);

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onOrientation);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrientation);
    };
  }, []);

  // Only pieces that can be bought are showcased on the home page.
  const homeProducts = products.filter((product) => product.inStock);
  const featuredProducts = homeProducts.slice(0, 4);
  const editorialProducts = homeProducts.slice(4, 8);
  // /api/collections returns published collections newest-first.
  const newestCollection = collections[0];

  const categoryCards = categories
    .filter((cat) => cat.isActive)
    .map((category) => {
      const count = homeProducts.filter((p) => p.category === category.name).length;
      const categoryProduct = homeProducts.find(
        (p) => p.category === category.name,
      );
      const image = category.image || categoryProduct?.images[0] || "";
      return { name: category.name, slug: category.slug, image, count };
    })
    .filter((c) => c.count > 0);

  return (
    <>
      {!preloaderDone && (
        <Preloader onReveal={handlePreloaderReveal} onComplete={handlePreloaderComplete} />
      )}

      <div
        className="min-h-screen bg-zibara-black text-zibara-cream"
        style={{ visibility: pageVisible ? "visible" : "hidden" }}
      >
        {/* ── HERO ─────────────────────────────────────── */}
        <section ref={heroRef} className="relative w-full h-screen overflow-hidden">
          <ParallaxHero
            src={pickImage('home_hero_image')}
            alt="ZIBARASTUDIO hero"
            sublabel="SEASON III"
            tone="crimson"
            variant="hero"
            className="absolute inset-0 w-full h-full"
            speed={0.25}
            sizes="100vw"
          />
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                "linear-gradient(to bottom, rgba(3,3,3,0.55) 0%, rgba(3,3,3,0.05) 38%, rgba(3,3,3,0.05) 58%, rgba(3,3,3,0.92) 100%)",
            }}
          />

          <div className="absolute bottom-12 left-6 md:left-12 right-6 md:right-auto max-w-[min(90vw,640px)]">
            <AnimatedHeading
              tag="h1"
              delay={introDelay + 0.1}
              className="font-display font-light text-zibara-cream text-[clamp(2.4rem,6vw,6rem)] leading-[0.95] tracking-tight uppercase"
              style={
                {
                  fontFamily: "var(--font-cormorant), serif",
                } as React.CSSProperties
              }
            >
              {getContentValue('home_hero_headline', 'For nights that matter.')}
            </AnimatedHeading>

            <AnimatedText
              delay={introDelay + 0.4}
              className="mt-6 text-[12px] tracking-[0.3em] font-mono text-zibara-cream/70 uppercase"
              onScroll={false}
            >
              {getContentValue('home_hero_subtext', 'Silhouette over decoration. Form over noise.')}
            </AnimatedText>

            <div className="mt-8 flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <Link
                href="/shop"
                className="inline-block px-8 py-3 border border-zibara-cream/35 text-[10px] uppercase tracking-[0.4em] font-mono text-zibara-cream/80 hover:bg-zibara-cream hover:text-zibara-black hover:border-zibara-cream transition-[background-color,color,border-color] duration-300"
              >
                Shop the Collection
              </Link>
              <Link
                href={newestCollection ? `/collections/${newestCollection.slug}` : "/collections"}
                className="text-[9px] tracking-[0.35em] uppercase font-mono text-zibara-cream/45 hover:text-zibara-cream/75 transition-colors"
              >
                {newestCollection ? `New: ${newestCollection.name} →` : "View Collections →"}
              </Link>
            </div>
          </div>
        </section>

        {/* ── BRAND STATEMENT ──────────────────────────── */}
        <section className="max-w-[900px] mx-auto px-6 md:px-8 py-24 md:py-32 bg-zibara-black">
          <AnimatedHeading
            tag="h2"
            onScroll
            className="font-display font-light text-[clamp(1.8rem,4vw,3.5rem)] leading-tight text-zibara-cream text-center"
            style={
              {
                fontFamily: "var(--font-cormorant), serif",
              } as React.CSSProperties
            }
          >
            {getContentValue('home_statement_heading', 'Afro-futurism built on the architecture of the African woman.')}
          </AnimatedHeading>
          <AnimatedText
            onScroll
            className="mt-6 text-[12px] tracking-widest font-mono text-zibara-cream/70 text-center uppercase"
          >
            {getContentValue('home_statement_subtext', 'Shape over pattern. Form over graphics. Presence over noise.')}
          </AnimatedText>
        </section>

        {/* ── FEATURED PRODUCTS ────────────────────────── */}
        {!isLoading && featuredProducts.length > 0 && (
          <section className="px-6 md:px-8 mb-24 max-w-[1400px] mx-auto">
            <div className="flex items-baseline justify-between mb-10">
              <span className="text-[11px] tracking-[0.4em] font-mono text-zibara-cream/65 uppercase">
                New Season
              </span>
              <Link
                href="/shop"
                className="text-[11px] tracking-[0.3em] font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors uppercase"
              >
                View All →
              </Link>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
              {featuredProducts.map((product, i) => (
                <Reveal key={product._id} delay={(i % 4) * 90}>
                  <Link
                    href={`/product/${product._id}`}
                    className="group block"
                  >
                    <ProductCardMedia
                      product={product}
                      sublabel={product.category || "NEW SEASON"}
                      variant="default"
                      tone={i % 2 === 0 ? "espresso" : "crimson"}
                      className="aspect-[3/4] mb-3"
                      sizes="(min-width: 768px) 25vw, 50vw"
                      showNew={i === 0}
                    />
                    <p className="text-[10px] md:text-[11px] uppercase tracking-wider font-mono text-zibara-cream/70 mb-1">
                      {product.name}
                    </p>
                    <ProductPrice product={product} className="text-[12px] md:text-sm font-mono text-zibara-gold" />
                  </Link>
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {/* ── EDITORIAL SPLIT ──────────────────────────── */}
        <section className="w-full mb-24 overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-0">
            {/* Left — large image */}
            <div className="relative aspect-[4/5] md:aspect-auto md:h-[80vh] overflow-hidden">
              <ParallaxImage
                src={pickImage('home_banner_image', 'home_editorial_image')}
                alt="ZIBARASTUDIO editorial"
                sublabel="MINUTES BEFORE MIDNIGHT"
                tone="espresso"
                variant="hero"
                className="absolute inset-0 w-full h-full"
                sizes="(min-width: 768px) 50vw, 100vw"
                speed={0.2}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-zibara-black/70 to-transparent pointer-events-none" />
              <div className="absolute bottom-8 left-8">
                <p className="text-[10px] tracking-[0.4em] font-mono text-zibara-cream/70 uppercase mb-2">
                  {getContentValue('home_editorial_label', 'Season III')}
                </p>
                <p
                  className="text-3xl md:text-5xl font-light text-zibara-cream uppercase whitespace-pre-line"
                  style={{ fontFamily: "var(--font-cormorant), serif" }}
                >
                  {getContentValue('home_editorial_title', 'Minutes Before\nMidnight')}
                </p>
              </div>
            </div>

            {/* Right — text + product grid */}
            <div className="bg-zibara-deep flex flex-col justify-between p-10 md:p-16">
              <div>
                <AnimatedHeading
                  tag="h2"
                  onScroll
                  className="font-display font-light text-[clamp(1.5rem,3vw,2.5rem)] leading-tight text-zibara-cream mb-6"
                  style={
                    {
                      fontFamily: "var(--font-cormorant), serif",
                    } as React.CSSProperties
                  }
                >
                  {getContentValue('home_editorial_heading', 'She looks in the mirror and evaluates.')}
                </AnimatedHeading>
                <AnimatedText
                  onScroll
                  className="text-[12px] font-mono text-zibara-cream/75 leading-loose tracking-wide"
                >
                  {getContentValue('home_editorial_copy', 'Is this the version of me I want the world to see tonight? That exact moment — composed, poised, certain — is where ZIBARASTUDIO lives.')}
                </AnimatedText>
                <Link
                  href="/collections"
                  className="inline-flex items-center gap-2 mt-8 text-[11px] tracking-[0.3em] uppercase font-mono text-zibara-cream/70 hover:text-zibara-cream border-b border-zibara-cream/30 hover:border-zibara-cream pb-0.5 transition-colors duration-300"
                >
                  Explore Collections →
                </Link>
              </div>

              {editorialProducts.length > 0 && (
                <div className="grid grid-cols-2 gap-3 mt-12">
                  {editorialProducts.slice(0, 2).map((product, i) => (
                    <Reveal key={product._id} delay={i * 90}>
                      <Link
                        href={`/product/${product._id}`}
                        className="group block"
                      >
                        <ProductCardMedia
                          product={product}
                          sublabel={product.category || "EDITORIAL"}
                          variant="compact"
                          tone="deep"
                          className="aspect-[3/4] mb-2"
                          sizes="(min-width: 768px) 20vw, 50vw"
                        />
                        <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream/75">
                          {product.name}
                        </p>
                      </Link>
                    </Reveal>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ── CATEGORIES ───────────────────────────────── */}
        {!isLoading && categoryCards.length > 0 && (
          <section className="px-6 md:px-8 mb-24 max-w-[1400px] mx-auto">
            <div className="flex items-baseline justify-between mb-10">
              <p className="text-[11px] tracking-[0.4em] font-mono text-zibara-cream/65 uppercase">
                Shop by Category
              </p>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
              {categoryCards.slice(0, 4).map((cat, i) => (
                <Reveal key={cat.name} delay={(i % 4) * 90}>
                  <Link
                    href={`/categories#${cat.slug}`}
                    className="group block"
                  >
                    <div className="relative aspect-[3/4] overflow-hidden bg-zibara-espresso mb-3">
                      <ProductImage
                        src={cat.image}
                        name={cat.name}
                        sublabel="CATEGORY"
                        variant="default"
                        tone={cat.image ? "espresso" : "olive"}
                        sizes="(min-width: 768px) 25vw, 50vw"
                        className="group-hover:scale-105 transition-transform duration-700"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-zibara-black/80 via-transparent to-transparent flex items-end p-4">
                        <div>
                          <p className="text-[11px] uppercase tracking-wider font-mono text-zibara-cream mb-0.5">
                            {cat.name}
                          </p>
                          <p className="text-[10px] font-mono text-zibara-cream/70">
                            {cat.count} {cat.count === 1 ? 'piece' : 'pieces'}
                          </p>
                        </div>
                      </div>
                    </div>
                  </Link>
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {/* ── CUSTOM ORDER BANNER ──────────────────────── */}
        <section className="relative w-full mb-24 overflow-hidden">
          <div className="relative h-[420px] md:h-auto md:aspect-[21/7]">
            <ParallaxImage
              src={pickImage('home_customs_image', 'home_custom_order_bg')}
              alt="Zibara Custom Order"
              sublabel="BESPOKE"
              tone="deep"
              variant="hero"
              className="absolute inset-0 w-full h-full"
              sizes="100vw"
              speed={0.2}
            />
            <div className="absolute inset-0 bg-zibara-black/55 pointer-events-none" />
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-8">
              <p className="text-[11px] tracking-[0.5em] font-mono text-zibara-cream/70 uppercase mb-4">
                {getContentValue('home_bespoke_label', 'Bespoke')}
              </p>
              <AnimatedHeading
                tag="h2"
                onScroll
                className="font-display font-light text-[clamp(2rem,5vw,4rem)] text-zibara-cream uppercase leading-tight mb-8 max-w-[20ch]"
                style={
                  {
                    fontFamily: "var(--font-cormorant), serif",
                  } as React.CSSProperties
                }
              >
                {getContentValue('home_bespoke_heading', 'Made for your exact silhouette.')}
              </AnimatedHeading>
              <Link
                href="/custom-order"
                className="inline-flex items-center gap-3 text-[10px] tracking-[0.35em] uppercase font-mono border border-zibara-cream/50 text-zibara-cream/90 px-6 md:px-8 py-3 hover:bg-zibara-cream hover:text-zibara-black transition-[background-color,color] duration-300"
              >
                {getContentValue('home_bespoke_cta', 'Start your custom order')}
              </Link>
            </div>
          </div>
        </section>

        {/* ── ASYMMETRIC EDITORIAL GRID ────────────────── */}
        {!isLoading && homeProducts.length >= 5 && (
          <section className="px-6 md:px-8 mb-24 max-w-[1400px] mx-auto">
            <div className="flex items-baseline justify-between mb-10">
              <span className="text-[11px] tracking-[0.4em] font-mono text-zibara-cream/65 uppercase">
                Curated for you
              </span>
            </div>

            {/* Desktop asymmetric 3-col grid. The four 4:3 tiles set the row
                heights and the lead piece spans both rows, so every cell is
                filled exactly at any width. */}
            <div
              className="hidden md:grid grid-cols-3 gap-4"
              style={{ gridTemplateRows: "auto auto" }}
            >
              <Link
                href={`/product/${homeProducts[0]._id}`}
                className="row-span-2 relative overflow-hidden group bg-zibara-espresso"
              >
                <ProductCardMedia
                  product={homeProducts[0]}
                  sublabel={homeProducts[0].category || "CURATED"}
                  variant="hero"
                  tone="crimson"
                  className="absolute inset-0"
                  sizes="33vw"
                  showCta={false}
                  framed={false}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-zibara-black/85 via-zibara-black/10 to-transparent flex items-end p-6">
                  <div>
                    <p className="text-xs uppercase tracking-wider font-mono text-zibara-cream mb-1">
                      {homeProducts[0].name}
                    </p>
                    <ProductPrice product={homeProducts[0]} className="text-sm font-mono text-zibara-cream/70" />
                  </div>
                </div>
              </Link>

              {homeProducts.slice(1, 5).map((p) => (
                <Link
                  key={p._id}
                  href={`/product/${p._id}`}
                  className="relative overflow-hidden group bg-zibara-espresso aspect-[4/3]"
                >
                  <ProductCardMedia
                    product={p}
                    sublabel={p.category || "CURATED"}
                    variant="compact"
                    tone="espresso"
                    className="w-full h-full"
                    sizes="33vw"
                    showCta={false}
                    framed={false}
                  />
                  <div className="absolute inset-0 bg-zibara-black/0 group-hover:bg-zibara-black/50 transition-colors duration-500 flex items-end p-4">
                    <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                      <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream">
                        {p.name}
                      </p>
                      <ProductPrice product={p} className="text-[11px] font-mono text-zibara-cream/70" />
                    </div>
                  </div>
                </Link>
              ))}
            </div>

            {/* Mobile 2-col grid */}
            <div className="md:hidden grid grid-cols-2 gap-3">
              {homeProducts.slice(0, 6).map((p, i) => (
                <Reveal key={p._id} delay={(i % 2) * 90}>
                  <Link href={`/product/${p._id}`} className="group block">
                    <ProductCardMedia
                      product={p}
                      sublabel={p.category || "CURATED"}
                      variant="compact"
                      tone="deep"
                      className="aspect-[3/4] mb-2"
                      sizes="50vw"
                      framed={false}
                    />
                    <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream/75">
                      {p.name}
                    </p>
                    <ProductPrice product={p} className="text-[11px] font-mono text-zibara-cream/90" />
                  </Link>
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {/* ── MARQUEE ──────────────────────────────────── */}
        <section className="overflow-hidden border-y border-zibara-cream/10 py-5 mb-24" aria-hidden="true">
          <div className="marquee-track">
            {Array(8)
              .fill(
                getContentValue('home_marquee', "ZIBARASTUDIO · AFRO-FUTURISM · LAGOS · ABUJA · LONDON · FOR THE WOMAN WHO ARRIVES COMPOSED · "),
              )
              .map((t: string, i: number) => (
                <span
                  key={i}
                  className="text-[11px] tracking-[0.5em] uppercase font-mono text-zibara-cream/72 mr-8 whitespace-nowrap"
                >
                  {t}
                </span>
              ))}
          </div>
        </section>

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Store",
              name: "ZIBARASTUDIO",
              description:
                "Afro-futurist fashion for the woman who arrives composed.",
              url: "https://zibara.store",
              address: { "@type": "PostalAddress", addressCountry: "NG" },
            }),
          }}
        />
      </div>
    </>
  );
}
