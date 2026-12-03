'use client';

import StoreImage from './StoreImage';
import type { PlaceholderTone, PlaceholderVariant } from './ZibaraPlaceholder';

interface ProductImageProps {
  src?: string;
  name: string;
  sublabel?: string;
  tone?: PlaceholderTone;
  variant?: PlaceholderVariant;
  className?: string;
  /** Rendered width hint for responsive srcsets, e.g. "(min-width: 768px) 25vw, 50vw". */
  sizes?: string;
  priority?: boolean;
}

const TONE_CYCLE: PlaceholderTone[] = ['espresso', 'crimson', 'deep', 'olive'];

export function pickTone(key: string): PlaceholderTone {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return TONE_CYCLE[Math.abs(hash) % TONE_CYCLE.length];
}

const DEFAULT_SIZES: Record<PlaceholderVariant, string> = {
  hero: '100vw',
  default: '(min-width: 768px) 25vw, 50vw',
  compact: '(min-width: 768px) 20vw, 50vw',
};

// Fills its nearest positioned ancestor (absolute inset-0), so the parent must
// be `relative` (or absolute) with a size — usually an aspect-ratio box.
export default function ProductImage({
  src,
  name,
  sublabel,
  tone,
  variant = 'default',
  className = '',
  sizes,
  priority = false,
}: ProductImageProps) {
  return (
    <StoreImage
      src={src}
      alt={name}
      sizes={sizes || DEFAULT_SIZES[variant]}
      priority={priority}
      className={className}
      placeholderLabel={name}
      placeholderSublabel={sublabel ?? 'ZIBARASTUDIO'}
      placeholderTone={tone ?? pickTone(name)}
      placeholderVariant={variant}
    />
  );
}
