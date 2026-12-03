'use client';

import type { Product } from '@/context/DataContext';
import DiscountBadge from './DiscountBadge';
import MuseumFrame, { useMuseumFrames } from './MuseumFrame';
import ProductImage, { pickTone } from './ProductImage';
import type { PlaceholderTone, PlaceholderVariant } from './ZibaraPlaceholder';

interface ProductCardMediaProps {
  product: Pick<Product, '_id' | 'name' | 'images' | 'category' | 'inStock' | 'price' | 'priceCurrency' | 'discount'>;
  sublabel?: string;
  tone?: PlaceholderTone;
  variant?: PlaceholderVariant;
  className?: string;
  imageClassName?: string;
  showNew?: boolean;
  showCta?: boolean;
  sizes?: string;
  priority?: boolean;
  /** Present the piece in a museum frame: follows the admin setting by default. */
  framed?: boolean;
}

// Margin utilities belong on whatever is outermost — the frame when there is
// one — so a framed card keeps the spacing its grid gave it.
const MARGIN_CLASS = /^-?m[trblxy]?-/;

export default function ProductCardMedia({
  product,
  sublabel,
  tone,
  variant = 'default',
  className = '',
  imageClassName = '',
  showNew = false,
  showCta = true,
  sizes,
  priority = false,
  framed,
}: ProductCardMediaProps) {
  const frameStyle = useMuseumFrames();
  // The images fill this box, so it must be positioned. A caller that places
  // it absolutely keeps that (Tailwind's `relative` would otherwise win).
  const placed = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className);
  const positioned = placed ? '' : 'relative ';
  // An absolutely placed tile is an editorial collage piece, not a hung work.
  const frame = !placed && (framed ?? Boolean(frameStyle));
  const classes = className.split(/\s+/).filter(Boolean);
  const outerClasses = frame ? classes.filter((c) => MARGIN_CLASS.test(c.split(':').pop() || '')).join(' ') : '';
  const mediaClasses = frame ? classes.filter((c) => !MARGIN_CLASS.test(c.split(':').pop() || '')).join(' ') : className;

  const media = (
    <div className={`${positioned}overflow-hidden bg-zibara-espresso ${mediaClasses}`}>
      <ProductImage
        src={product.images[0]}
        name={product.name}
        sublabel={sublabel ?? product.category ?? 'THE COLLECTION'}
        variant={variant}
        tone={tone ?? pickTone(product._id)}
        sizes={sizes}
        priority={priority}
        className={`transition-transform duration-700 ease-out group-hover:scale-105 ${imageClassName}`}
      />

      {product.images[1] && (
        <ProductImage
          src={product.images[1]}
          name={product.name}
          sublabel="SECOND LOOK"
          variant={variant}
          tone="deep"
          sizes={sizes}
          className="opacity-0 group-hover:opacity-100 transition-opacity duration-500"
        />
      )}

      {showNew && (
        <span className="absolute top-3 left-3 z-10 text-[7px] tracking-[0.3em] font-mono border border-zibara-cream/40 text-zibara-cream/80 px-1.5 py-0.5 uppercase">
          New
        </span>
      )}

      {!product.inStock ? (
        <span className="absolute top-3 right-3 z-10 text-[7px] tracking-[0.3em] font-mono bg-zibara-espresso/80 text-zibara-cream/70 px-1.5 py-0.5 uppercase">
          Sold out
        </span>
      ) : (
        <DiscountBadge product={product} />
      )}

      {showCta && (
        <div className="absolute bottom-0 inset-x-0 z-10 p-4 translate-y-full group-hover:translate-y-0 transition-transform duration-300 ease-out bg-gradient-to-t from-zibara-black to-transparent">
          <span className="text-[9px] tracking-widest font-mono text-zibara-cream/70 uppercase">
            View piece →
          </span>
        </div>
      )}
    </div>
  );

  return frame && frameStyle ? <MuseumFrame styleId={frameStyle.id} className={outerClasses}>{media}</MuseumFrame> : media;
}
