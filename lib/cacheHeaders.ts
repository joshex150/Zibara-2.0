// Cache-Control for public catalogue endpoints (products, collections,
// categories, site content). Everything they return is edited in the admin.
// The admin's save clears the server's tagged data cache, but nothing clears a
// CDN's copy of an API response, so a shared cache here would keep serving
// the old answer for minutes after a save. The storefront normally renders
// from the page's own server snapshot; these endpoints are its fallback and
// must always answer with what is saved now.
export const PUBLIC_FRESH = 'public, max-age=0, must-revalidate';
