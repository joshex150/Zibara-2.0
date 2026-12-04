import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { COUNTRY_COOKIE, edgeCountry } from '@/lib/geoCurrency';

const PRODUCTION_HOSTS = new Set(['zibara.store', 'www.zibara.store']);

export function proxy(request: NextRequest) {
  const { hostname } = request.nextUrl;
  if (PRODUCTION_HOSTS.has(hostname)) {
    const forwardedProto = request.headers.get('x-forwarded-proto');
    if (forwardedProto === 'http' || request.nextUrl.protocol === 'http:') {
      const httpsUrl = request.nextUrl.clone();
      httpsUrl.protocol = 'https:';
      return NextResponse.redirect(httpsUrl, 308);
    }
  }
  const response = NextResponse.next();

  // Surface the edge-detected country to the storefront, so the currency can
  // be chosen on the first render with no detection round trip. Non-HttpOnly
  // so the client can read it.
  const country = edgeCountry(request.headers);
  if (country && request.cookies.get(COUNTRY_COOKIE)?.value !== country) {
    response.cookies.set(COUNTRY_COOKIE, country, {
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
      sameSite: 'lax',
      secure: request.nextUrl.protocol === 'https:',
    });
  }
  return response;
}

// Pages only. The proxy runs as a function on every request it matches, so
// API calls (analytics beacons, the checkout), Next's assets and every file
// with an extension (images, frames, fonts, robots.txt, the sitemap) skip it.
export const config = {
  matcher: ['/((?!api/|_next/|.*\\.[A-Za-z0-9]+$).*)'],
};
