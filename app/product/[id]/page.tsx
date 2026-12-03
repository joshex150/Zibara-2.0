"use client";

import React, { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Link } from "next-view-transitions";
import { Minus, Plus, ChevronDown, Share2 } from "lucide-react";
import { useData } from "@/context/DataContext";
import { useCart } from "@/context/CartContext";
import { useCurrency } from "@/context/CurrencyContext";
import AnimatedHeading from "@/components/AnimatedHeading";
import ProductCardMedia from "@/components/ProductCardMedia";
import ProductImage, { pickTone } from "@/components/ProductImage";
import ProductPrice from "@/components/ProductPrice";
import StoreImage from "@/components/StoreImage";
import PageLoadingState from "@/components/PageLoadingState";
import Reveal from "@/components/Reveal";
import MuseumFrame, { useMuseumFrames } from "@/components/MuseumFrame";
import { getActiveProductPrice } from "@/lib/productPricing";
import { getSwatchStyle } from "@/lib/colorSwatch";
import toast from "react-hot-toast";

const TOAST_STYLE = {
  background: "#0a0806",
  color: "#EFEFC9",
  border: "1px solid rgba(239,239,201,0.1)",
};

// The product cards' copy of a cover photo is requested with these sizes, so
// the gallery can show it instantly (from cache) while the full-size photo
// loads over it.
const CARD_SIZES = "(min-width: 768px) 25vw, 50vw";

const normalizeList = (value: unknown, fallback: string[]) =>
  Array.isArray(value)
    ? value.filter(Boolean).map(String)
    : typeof value === "string" && value.trim()
      ? value.split("\n").map((line) => line.trim()).filter(Boolean)
      : fallback;

export default function ProductDetailPage() {
  const params = useParams();
  const { addToCart } = useCart();
  const { products, productsLoading, getContentValue } = useData();
  const { formatPrice } = useCurrency();

  const product = products.find((p) => p._id === params.id);
  const productId = product?._id;
  const productColors = useMemo(() => (product?.colors?.length ? product.colors : []), [product]);
  const productImages = useMemo(() => (product?.images?.length ? product.images : []), [product]);

  const [selectedSize, setSelectedSize] = useState("");
  const [selectedColor, setSelectedColor] = useState(productColors[0]?.name ?? "");
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [careOpen, setCareOpen] = useState(false);
  const [addedToCart, setAddedToCart] = useState(false);
  const [shared, setShared] = useState(false);
  const framed = Boolean(useMuseumFrames());

  // Selections must not leak between products (related-product links reuse
  // this page). Resetting during render, not in an effect, means the new
  // product never paints even one frame with the previous one's choices.
  const [selectionsFor, setSelectionsFor] = useState(productId);
  if (selectionsFor !== productId) {
    setSelectionsFor(productId);
    setSelectedSize("");
    setQuantity(1);
    setSelectedImageIndex(0);
    setAddedToCart(false);
  }

  const activeColor = productColors.find((color) => color.name === selectedColor)
    ? selectedColor
    : productColors[0]?.name ?? "";
  const activeImageIndex = selectedImageIndex < productImages.length ? selectedImageIndex : 0;

  if (productsLoading) return <PageLoadingState label="Loading piece" />;

  if (!product) {
    return (
      <div className="min-h-screen bg-zibara-black flex flex-col items-center justify-center gap-4 pt-24">
        <p className="text-[11px] font-mono text-zibara-cream/70 tracking-widest uppercase">
          Piece not found
        </p>
        <Link
          href="/shop"
          className="text-[10px] font-mono text-zibara-cream/60 hover:text-zibara-cream transition-colors tracking-widest uppercase border-b border-current pb-0.5"
        >
          Return to collection →
        </Link>
      </div>
    );
  }

  const pricing = getActiveProductPrice(product);
  const discountPercent = pricing.discounted && pricing.originalPrice > 0
    ? Math.round((1 - pricing.price / pricing.originalPrice) * 100)
    : 0;

  const handleAddToCart = () => {
    if (!product.inStock) {
      toast.error("This piece is sold out", { style: TOAST_STYLE });
      return;
    }
    if (product.sizes?.length && !selectedSize) {
      toast.error("Please select a size", { style: TOAST_STYLE });
      return;
    }
    addToCart({
      id: product._id,
      name: product.name,
      price: product.price,
      priceCurrency: pricing.currency,
      size: selectedSize,
      color: activeColor || undefined,
      image: productImages[0] || "",
      expressProductionEligible: product.expressProductionEligible !== false,
    }, quantity);
    setAddedToCart(true);
    toast.success("Added to bag", { style: TOAST_STYLE });
    window.setTimeout(() => setAddedToCart(false), 3000);
  };

  const handleShare = async () => {
    const shareData = {
      title: product.name,
      text: `${product.name} — ZIBARASTUDIO`,
      url: window.location.href,
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareData.url);
      }
      setShared(true);
      window.setTimeout(() => setShared(false), 2000);
    } catch {
      // Dismissing the share sheet is not an error worth surfacing.
    }
  };

  const productDetails = product.details?.length
    ? product.details
    : normalizeList(getContentValue("default_product_details", []), []);
  const careInstructions = product.care?.length
    ? product.care
    : normalizeList(getContentValue("default_care_instructions", []), []);

  // Same category first, then the newest of the rest, so there are always
  // four suggestions when the catalogue has them.
  const otherProducts = products.filter((p) => p._id !== product._id && p.inStock);
  const relatedProducts = [
    ...otherProducts.filter((p) => p.category === product.category),
    ...otherProducts.filter((p) => p.category !== product.category),
  ].slice(0, 4);

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      {/* Breadcrumb */}
      <div className="max-w-[1400px] mx-auto px-6 md:px-8 py-5">
        <div className="flex items-center gap-2 text-[10px] font-mono text-zibara-cream/75 tracking-widest uppercase">
          <Link href="/" className="hover:text-zibara-cream transition-colors">
            Home
          </Link>
          <span>/</span>
          <Link
            href="/shop"
            className="hover:text-zibara-cream transition-colors"
          >
            Shop
          </Link>
          <span>/</span>
          <span className="text-zibara-cream truncate">{product.name}</span>
        </div>
      </div>

      {/* Main product section */}
      <section className="max-w-[1400px] mx-auto px-6 md:px-8 py-8 md:py-12">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-16 lg:gap-24">
          {/* ── LEFT: Image gallery ───────────── */}
          <div className="flex flex-col gap-3">
            <div className="flex gap-3">
              {productImages.length > 1 && (
                <div className="hidden md:flex flex-col gap-2 w-[68px] flex-shrink-0">
                  {productImages.map((img, i) => (
                    <button
                      key={i}
                      onClick={() => setSelectedImageIndex(i)}
                      aria-label={`Show view ${i + 1}`}
                      aria-pressed={activeImageIndex === i}
                      className={`relative w-full aspect-[3/4] overflow-hidden transition-opacity duration-300 border-b-2 ${
                        activeImageIndex === i
                          ? "border-zibara-cream"
                          : "border-transparent opacity-40 hover:opacity-75"
                      }`}
                    >
                      <ProductImage
                        src={img}
                        name={product.name}
                        sublabel={`VIEW ${i + 1}`}
                        variant="compact"
                        tone={pickTone(`${product._id}-${i}`)}
                        sizes="68px"
                      />
                    </button>
                  ))}
                </div>
              )}
              <div className="flex-1 min-w-0">
              <MuseumFrame size="feature">
              <div className="relative aspect-[3/4] overflow-hidden bg-zibara-espresso">
                {activeImageIndex === 0 && (
                  <StoreImage
                    src={productImages[0]}
                    alt=""
                    sizes={CARD_SIZES}
                    placeholderTone={pickTone(`${product._id}-0`)}
                    placeholderVariant="hero"
                    hidePlaceholderLabel
                  />
                )}
                <ProductImage
                  src={productImages[activeImageIndex]}
                  name={product.name}
                  sublabel={activeColor || product.category || "ZIBARASTUDIO"}
                  variant="hero"
                  tone={pickTone(`${product._id}-${activeImageIndex}`)}
                  sizes="(min-width: 768px) 50vw, 100vw"
                  priority
                />
                {!product.inStock ? (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-zibara-black/50">
                    <span className="text-[11px] tracking-[0.4em] font-mono text-zibara-cream uppercase border border-zibara-cream/40 px-4 py-2">
                      Sold Out
                    </span>
                  </div>
                ) : discountPercent > 0 && (
                  <span className="absolute right-3 top-3 z-10 bg-zibara-crimson px-2 py-1 text-[9px] font-mono uppercase tracking-[0.25em] text-zibara-cream">
                    −{discountPercent}%
                  </span>
                )}
              </div>
              </MuseumFrame>
              {framed && (
                // A museum wall label: what the piece is and what it is made of.
                <div className="museum-label">
                  <span className="truncate">{product.category || "ZIBARASTUDIO"}</span>
                  <span className="truncate text-right">{product.material || "Studio piece"}</span>
                </div>
              )}
              </div>
            </div>

            {/* Mobile thumbnail strip — desktop uses the vertical column above */}
            {productImages.length > 1 && (
              <div className="flex md:hidden gap-2 overflow-x-auto scrollbar-hide pb-1 -mx-1 px-1">
                {productImages.map((img, i) => (
                  <button
                    key={i}
                    onClick={() => setSelectedImageIndex(i)}
                    aria-label={`Show view ${i + 1}`}
                    aria-pressed={activeImageIndex === i}
                    className={`relative w-16 aspect-[3/4] flex-shrink-0 overflow-hidden transition-opacity duration-300 border-b-2 ${
                      activeImageIndex === i
                        ? "border-zibara-cream"
                        : "border-transparent opacity-40"
                    }`}
                  >
                    <ProductImage
                      src={img}
                      name={product.name}
                      sublabel={`VIEW ${i + 1}`}
                      variant="compact"
                      tone={pickTone(`${product._id}-${i}`)}
                      sizes="64px"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ── RIGHT: Product info ───────────── */}
          <div className="md:sticky md:top-28 md:self-start space-y-8">
            {/* Category tag */}
            {product.category && (
              <p className="text-[9px] tracking-[0.4em] font-mono text-zibara-cream/70 uppercase">
                {product.category}
              </p>
            )}

            {/* Product name */}
            <AnimatedHeading
              tag="h1"
              className="font-display font-light text-[clamp(2rem,4vw,3.5rem)] leading-tight text-zibara-cream uppercase"
              style={
                {
                  fontFamily: "var(--font-cormorant), serif",
                } as React.CSSProperties
              }
            >
              {product.name}
            </AnimatedHeading>

            {/* Price */}
            <div>
              <p className="price-text text-2xl font-mono text-zibara-gold">
                {pricing.discounted && (
                  <span className="mr-3 text-base text-zibara-cream/45 line-through">
                    {formatPrice(pricing.originalPrice, pricing.currency)}
                  </span>
                )}
                {formatPrice(pricing.price, pricing.currency) || " "}
              </p>
              <p className="mt-1 text-[9px] tracking-[0.35em] font-mono text-zibara-cream/45 uppercase">
                Tax included
              </p>
            </div>

            {/* Description */}
            {product.description && (
              <p className="text-[11px] font-mono text-zibara-cream/75 leading-loose max-w-sm">
                {product.description}
              </p>
            )}

            {/* Color selector */}
            {productColors.length > 0 && (
              <div className="space-y-3">
                <p className="text-[9px] tracking-[0.35em] font-mono text-zibara-cream/70 uppercase">
                  Colour —{" "}
                  <span className="text-zibara-cream">{activeColor}</span>
                </p>
                <div className="flex gap-3 flex-wrap">
                  {productColors.map((color) => (
                    <button
                      key={color.name}
                      type="button"
                      onClick={() => setSelectedColor(color.name)}
                      title={color.name}
                      aria-label={`Select colour ${color.name}`}
                      aria-pressed={activeColor === color.name}
                      className={`w-7 h-7 rounded-full transition-shadow duration-200 ring-1 ring-offset-2 ring-offset-zibara-black ${
                        activeColor === color.name
                          ? "ring-zibara-cream/60"
                          : "ring-transparent hover:ring-zibara-cream/20"
                      }`}
                      style={getSwatchStyle(color.name, color.hex)}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Size selector */}
            {product.sizes?.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-[9px] tracking-[0.35em] font-mono text-zibara-cream/70 uppercase">
                    Size{selectedSize && <span className="text-zibara-cream"> — {selectedSize}</span>}
                  </p>
                  <Link
                    href="/size-guide"
                    className="text-[9px] tracking-widest font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors uppercase border-b border-current pb-0"
                  >
                    Size guide
                  </Link>
                </div>
                <div className="flex flex-wrap gap-2">
                  {product.sizes.map((size: string) => (
                    <button
                      key={size}
                      onClick={() => setSelectedSize(size)}
                      aria-pressed={selectedSize === size}
                      // A constant 2px bottom border (only its colour changes)
                      // keeps every size chip the same height when selected.
                      className={`min-w-[44px] px-3 pt-2 pb-1.5 text-[10px] tracking-widest font-mono uppercase transition-colors duration-200 border-b-2 ${
                        selectedSize === size
                          ? "text-zibara-cream border-zibara-cream"
                          : "text-zibara-cream/65 border-zibara-cream/20 hover:border-zibara-cream/65 hover:text-zibara-cream"
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quantity */}
            <div className="space-y-3">
              <p className="text-[9px] tracking-[0.35em] font-mono text-zibara-cream/70 uppercase">
                Quantity
              </p>
              <div className="flex items-center gap-4">
                <div className="inline-flex items-center border border-zibara-cream/25">
                  <button
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                    className="w-10 h-10 flex items-center justify-center text-zibara-cream/65 hover:text-zibara-cream transition-colors"
                  >
                    <Minus size={12} />
                  </button>
                  <span className="w-10 text-center text-[11px] font-mono text-zibara-cream tabular-nums">
                    {quantity}
                  </span>
                  <button
                    onClick={() => setQuantity((q) => q + 1)}
                    aria-label="Increase quantity"
                    className="w-10 h-10 flex items-center justify-center text-zibara-cream/65 hover:text-zibara-cream transition-colors"
                  >
                    <Plus size={12} />
                  </button>
                </div>
                <button
                  onClick={handleShare}
                  aria-label="Share this piece"
                  className="w-10 h-10 flex items-center justify-center border border-zibara-cream/25 text-zibara-cream/65 hover:text-zibara-cream hover:border-zibara-cream/50 transition-colors"
                >
                  <Share2 size={13} />
                </button>
                <span
                  role="status"
                  className={`text-[9px] tracking-[0.3em] font-mono uppercase text-zibara-cream/60 transition-opacity duration-300 ${shared ? "opacity-100" : "opacity-0"}`}
                >
                  Link copied
                </span>
              </div>
            </div>

            {/* Add to bag */}
            <button
              onClick={handleAddToCart}
              disabled={!product.inStock}
              className={`w-full py-4 text-[10px] tracking-[0.4em] uppercase font-mono transition-colors duration-300 border ${
                !product.inStock
                  ? "border-zibara-cream/10 text-zibara-cream/30 cursor-not-allowed"
                  : addedToCart
                    ? "bg-zibara-cream border-zibara-cream text-zibara-black"
                    : "bg-zibara-crimson border-zibara-crimson text-zibara-cream hover:bg-zibara-cream hover:text-zibara-black hover:border-zibara-cream"
              }`}
            >
              {!product.inStock
                ? "Sold Out"
                : addedToCart
                  ? "Added to Bag ✓"
                  : "Add to Bag"}
            </button>

            {/* Accordion: Details */}
            <div className="border-t border-zibara-cream/10">
              <button
                onClick={() => setDetailsOpen((o) => !o)}
                aria-expanded={detailsOpen}
                className="w-full flex items-center justify-between py-4 text-[10px] tracking-[0.35em] font-mono text-zibara-cream/70 hover:text-zibara-cream transition-colors uppercase"
              >
                Details
                <ChevronDown
                  size={14}
                  className={`transition-transform duration-300 ${detailsOpen ? "rotate-180" : ""}`}
                />
              </button>
              {detailsOpen && (
                <div className="pb-4 space-y-2 text-[10px] font-mono text-zibara-cream/70 leading-loose">
                  {product.material && <p>Material: {product.material}</p>}
                  {product.sizes?.length > 0 && (
                    <p>Available sizes: {product.sizes.join(", ")}</p>
                  )}
                  {productDetails.map((detail, idx) => (
                    <p key={idx}>— {detail}</p>
                  ))}
                </div>
              )}
            </div>

            {/* Accordion: Care */}
            {careInstructions.length > 0 && (
              <div className="border-t border-zibara-cream/10">
                <button
                  onClick={() => setCareOpen((o) => !o)}
                  aria-expanded={careOpen}
                  className="w-full flex items-center justify-between py-4 text-[10px] tracking-[0.35em] font-mono text-zibara-cream/70 hover:text-zibara-cream transition-colors uppercase"
                >
                  Care Instructions
                  <ChevronDown
                    size={14}
                    className={`transition-transform duration-300 ${careOpen ? "rotate-180" : ""}`}
                  />
                </button>
                {careOpen && (
                  <ul className="pb-4 space-y-1">
                    {careInstructions.map((c: string, i: number) => (
                      <li
                        key={i}
                        className="text-[10px] font-mono text-zibara-cream/70"
                      >
                        — {c}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="border-t border-zibara-cream/10 pt-4">
              <p className="text-[9px] font-mono text-zibara-cream/65 tracking-wider">
                {getContentValue("product_shipping_note", "Shipping is calculated from your delivery country at checkout.")}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Related products */}
      {relatedProducts.length > 0 && (
        <section className="max-w-[1400px] mx-auto px-6 md:px-8 py-16 border-t border-zibara-cream/10">
          <div className="flex items-center justify-between mb-8">
            <p className="text-[10px] tracking-[0.4em] font-mono text-zibara-cream/70 uppercase">
              You may also consider
            </p>
            <Link
              href="/shop"
              className="text-[10px] tracking-widest font-mono text-zibara-cream/55 hover:text-zibara-cream transition-colors uppercase"
            >
              View all →
            </Link>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {relatedProducts.map((p, i) => (
              <Reveal key={p._id} delay={(i % 4) * 90}>
                <Link href={`/product/${p._id}`} className="group block">
                  <ProductCardMedia
                    product={p}
                    sublabel={p.category || "RELATED"}
                    variant="compact"
                    tone={
                      (["espresso", "crimson", "deep", "olive"] as const)[i % 4]
                    }
                    className="aspect-[3/4] mb-3"
                    sizes={CARD_SIZES}
                  />
                  <p className="text-[9px] uppercase tracking-wider font-mono text-zibara-cream/80 mb-0.5">
                    {p.name}
                  </p>
                  <ProductPrice product={p} className="text-[10px] font-mono text-zibara-cream" />
                </Link>
              </Reveal>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
