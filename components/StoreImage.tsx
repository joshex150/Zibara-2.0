"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { isCloudinarySource, withCloudinaryTransform } from "@/lib/cloudinaryUrl";
import ZibaraPlaceholder, { type PlaceholderTone, type PlaceholderVariant } from "@/components/ZibaraPlaceholder";

interface StoreImageProps {
  src?: string;
  alt: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
  quality?: number;
  /** Branded stand-in shown when there is no usable image. */
  placeholderLabel?: string;
  placeholderSublabel?: string;
  placeholderTone?: PlaceholderTone;
  placeholderVariant?: PlaceholderVariant;
  hidePlaceholderLabel?: boolean;
  /** Reports whether the branded placeholder (vs a real image) is showing. */
  onPlaceholderChange?: (showing: boolean) => void;
}

// True when src points at a real product/site image rather than a missing
// value, a placehold.co seed URL or a `zibara://` stub (those render the
// branded placeholder).
export function isRenderableImageSource(src?: string): boolean {
  const value = src?.trim();
  return Boolean(value && !value.includes("placehold.co") && !value.startsWith("zibara://"));
}

// Cloudinary images are served straight from Cloudinary's CDN with on-the-fly
// resizing (f_auto,q_auto,w_*). This bypasses the Next.js image optimizer,
// whose proxy fetch can time out and 500 on slow connections, and keeps a
// 4000px original from ever being shipped into a 300px card.
const cloudinaryLoader = ({ src, width }: { src: string; width: number }) =>
  withCloudinaryTransform(src, `f_auto,q_auto:good,w_${width},c_limit`);

type Stage = "optimized" | "original" | "failed";

export default function StoreImage({
  src,
  alt,
  className = "",
  sizes = "100vw",
  priority = false,
  quality = 85,
  placeholderLabel,
  placeholderSublabel = "ZIBARASTUDIO",
  placeholderTone = "espresso",
  placeholderVariant = "default",
  hidePlaceholderLabel = false,
  onPlaceholderChange,
}: StoreImageProps) {
  // Each source walks optimized → original → failed. A transformed delivery
  // that errors (a Cloudinary account with strict transformations, a CDN
  // hiccup) retries the untouched original before giving up on the image, so
  // the optimisation can never be the reason a picture goes missing.
  const [failure, setFailure] = useState<{ src: string; stage: Stage } | null>(null);
  const stage: Stage = failure && failure.src === src?.trim() ? failure.stage : "optimized";
  const usableSource = isRenderableImageSource(src) && stage !== "failed";

  useEffect(() => {
    onPlaceholderChange?.(!usableSource);
  }, [usableSource, onPlaceholderChange]);

  if (!usableSource) {
    // Branded stand-in that obeys the same absolute-fill contract as the real
    // image, so it renders identically in every aspect-ratio container.
    return (
      <ZibaraPlaceholder
        label={placeholderLabel || alt}
        sublabel={placeholderSublabel}
        tone={placeholderTone}
        variant={placeholderVariant}
        hideLabel={hidePlaceholderLabel}
        className={`absolute inset-0 h-full w-full ${className}`}
      />
    );
  }

  const source = (src as string).trim();
  const useCloudinary = stage === "optimized" && isCloudinarySource(source);
  const unoptimized = stage === "original";

  return (
    <Image
      key={`${source}-${stage}`}
      src={source}
      alt={alt}
      fill
      sizes={sizes}
      quality={quality}
      priority={priority}
      unoptimized={unoptimized}
      loader={useCloudinary ? cloudinaryLoader : undefined}
      onError={() => setFailure({ src: source, stage: stage === "optimized" ? "original" : "failed" })}
      className={`object-cover object-center ${className}`}
    />
  );
}
