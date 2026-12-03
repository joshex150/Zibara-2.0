// Pure URL helpers for Cloudinary's on-the-fly transformation CDN. Injecting a
// transform segment after "/upload/" lets the CDN resize and re-encode on
// delivery, so we never ship a multi-megabyte original into a small box. Shared
// by StoreImage (customer-facing responsive loader) and the admin preview
// thumbnails so the logic lives in exactly one place.

// True when the URL is a Cloudinary delivery URL we can inject transforms into.
export function isCloudinarySource(src: string): boolean {
  return src.includes("res.cloudinary.com") && src.includes("/upload/");
}

// Inserts a transformation segment right after "/upload/". Non-Cloudinary URLs
// (blob: upload previews, unsplash, data URIs) are returned untouched so this
// is always safe to call on an arbitrary image src.
export function withCloudinaryTransform(src: string, transform: string): string {
  return isCloudinarySource(src)
    ? src.replace("/upload/", `/upload/${transform}/`)
    : src;
}

// Auto format (AVIF/WebP) + auto quality, width-capped and never upscaled
// (c_limit). For fixed-size previews where the display width is known ahead of
// time — pass ~2x the CSS box so it stays crisp on retina screens.
export function cloudinaryThumb(src: string, width: number): string {
  return withCloudinaryTransform(src, `f_auto,q_auto,w_${width},c_limit`);
}
