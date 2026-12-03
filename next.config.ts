import type { NextConfig } from "next";

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://res.cloudinary.com https://images.unsplash.com",
  "font-src 'self' data:",
  // api.cloudinary.com is required for signed direct-to-Cloudinary uploads;
  // ws:/wss: keeps the dev HMR websocket working.
  `connect-src 'self' https://api.flutterwave.com https://*.flutterwave.com https://api.cloudinary.com${process.env.NODE_ENV === 'development' ? ' ws: wss:' : ''}`,
  // 'self' is the admin heatmap showing the shop's own pages.
  "frame-src 'self' https://*.flutterwave.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // The admin heatmap shows the shop's own pages in a frame. Nobody else may.
  "frame-ancestors 'self'",
  process.env.NODE_ENV === 'production' ? 'upgrade-insecure-requests' : '',
].filter(Boolean).join('; ');

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-XSS-Protection", value: "1; mode=block" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(self), usb=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  serverExternalPackages: ["@countrystatecity/countries"],
  outputFileTracingIncludes: {
    "/api/locations": ["./node_modules/@countrystatecity/countries/dist/data/**/*"],
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "res.cloudinary.com" },
      { protocol: "https", hostname: "images.unsplash.com" },
    ],
    formats: ["image/avif", "image/webp"],
    qualities: [75, 85],
    // A small width ladder so the same asset resolves to the same URL in
    // every context (card, thumbnail, gallery) and stays browser-cached
    // across pages instead of refetching a new size per page.
    deviceSizes: [480, 960, 1440, 1920],
    imageSizes: [64, 128, 240],
  },
  poweredByHeader: false,
  compress: true,
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // Frame art never changes in place (a new frame gets a new file name),
      // so browsers can keep it and every card reuses the cached copy.
      { source: "/frames/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
