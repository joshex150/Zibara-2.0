'use client';

import { useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import StoreImage, { isRenderableImageSource } from './StoreImage';
import type { PlaceholderTone, PlaceholderVariant } from './ZibaraPlaceholder';
import { parallaxCover, parallaxCoverStyle, parallaxProgress } from '@/lib/parallaxCover';
import { useIsomorphicLayoutEffect } from '@/lib/useIsomorphicLayoutEffect';

gsap.registerPlugin(ScrollTrigger);

export interface ParallaxImageProps {
  src?: string;
  alt: string;
  /** Classes for the frame. It must have a size (absolute inset-0, aspect-*, h-*). */
  className?: string;
  imageClassName?: string;
  speed?: number;
  sizes?: string;
  priority?: boolean;
  tone?: PlaceholderTone;
  sublabel?: string;
  variant?: PlaceholderVariant;
  hidePlaceholderLabel?: boolean;
}

// How far each branded-placeholder layer drifts relative to the frame, as a
// fraction of the media's travel. Negative moves against the scroll.
const PLACEHOLDER_LAYERS: Array<[selector: string, factor: number]> = [
  ['.zibara-placeholder-glow, .zibara-placeholder-shimmer', -0.55],
  ['.zibara-placeholder-ring-primary, .zibara-placeholder-ring-secondary', 0.35],
  ['.zibara-placeholder-panel', -0.18],
];

// The scrub's smoothing — the same feel as ScrollTrigger's `scrub: 0.7`.
const FOLLOW = { duration: 0.7, ease: 'power3.out' } as const;

export default function ParallaxImage({
  src,
  alt,
  className = '',
  imageClassName = '',
  speed = 0.3,
  sizes = '100vw',
  priority = false,
  tone = 'espresso',
  sublabel = 'ZIBARASTUDIO',
  variant = 'hero',
  hidePlaceholderLabel = false,
}: ParallaxImageProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  // Tracks what StoreImage actually renders, including load-failure fallback.
  const [placeholderShowing, setPlaceholderShowing] = useState(() => !isRenderableImageSource(src));

  useIsomorphicLayoutEffect(() => {
    const wrap = wrapRef.current;
    const media = mediaRef.current;
    if (!wrap || !media || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const { travel, baseScale } = parallaxCover(speed);
    // Where the frame sits right now. The media is drawn at shift 0 here —
    // identical to the server-rendered pre-transform — and the scroll moves it
    // relative to this point, so taking over is a visual no-op.
    const origin = parallaxProgress(wrap);

    const context = gsap.context(() => {
      gsap.set(media, { scale: baseScale, yPercent: 0, force3D: true });
      const followers: Array<[(value: number) => void, number]> = [
        [gsap.quickTo(media, 'yPercent', FOLLOW), 1],
      ];
      if (placeholderShowing) {
        PLACEHOLDER_LAYERS.forEach(([selector, factor]) => {
          const layers = media.querySelectorAll(selector);
          if (!layers.length) return;
          gsap.set(layers, { yPercent: 0, force3D: true });
          followers.push([gsap.quickTo(layers, 'yPercent', FOLLOW), factor]);
        });
      }

      ScrollTrigger.create({
        trigger: wrap,
        start: 'top bottom',
        end: 'bottom top',
        onUpdate: (self) => {
          const offset = (self.progress - origin) * travel;
          followers.forEach(([follow, factor]) => follow(offset * factor));
        },
      });
    }, wrap);

    const refresh = () => ScrollTrigger.refresh();
    window.addEventListener('load', refresh);
    return () => {
      window.removeEventListener('load', refresh);
      context.revert();
    };
  }, [speed, src, placeholderShowing]);

  return (
    <div ref={wrapRef} className={`overflow-hidden ${className}`}>
      <div
        ref={mediaRef}
        // parallax-media pre-applies the cover-scale in the server-rendered
        // HTML so the image never paints unscaled and then snaps once GSAP
        // initializes after hydration.
        className="parallax-media relative h-full w-full origin-center will-change-transform"
        style={parallaxCoverStyle(speed)}
      >
        <StoreImage
          src={src}
          alt={alt}
          sizes={sizes}
          priority={priority}
          className={imageClassName}
          placeholderLabel={alt}
          placeholderSublabel={sublabel}
          placeholderTone={tone}
          placeholderVariant={variant}
          hidePlaceholderLabel={hidePlaceholderLabel}
          onPlaceholderChange={setPlaceholderShowing}
        />
      </div>
    </div>
  );
}
