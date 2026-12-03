import type { Product } from '@/context/DataContext';
import DiscountBadge from './DiscountBadge';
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
}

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
}: ProductCardMediaProps) {
  // The images fill this box, so it must be positioned. A caller that places
  // it absolutely keeps that (Tailwind's `relative` would otherwise win).
  const positioned = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className) ? '' : 'relative ';
  return (
    <div className={`${positioned}overflow-hidden bg-zibara-espresso ${className}`}>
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
}
