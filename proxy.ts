import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { COUNTRY_COOKIE, edgeCountry } from '@/lib/geoCurrency';

const PRODUCTION_HOSTS = new Set(['zibara.store', 'www.zibara.store']);

export function proxy(request: NextRequest) {
  const { hostname, pathname } = request.nextUrl;
  if (PRODUCTION_HOSTS.has(hostname)) {
    const forwardedProto = request.headers.get('x-forwarded-proto');
    if (forwardedProto === 'http' || request.nextUrl.protocol === 'http:') {
      const httpsUrl = request.nextUrl.clone();
      httpsUrl.protocol = 'https:';
      return NextResponse.redirect(httpsUrl, 308);
    }
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-request-id', request.headers.get('x-request-id') || crypto.randomUUID());
  const response = NextResponse.next({ request: { headers: requestHeaders } });

  // Surface the edge-detected country to the storefront, so the currency can
  // be chosen on the first render with no detection round trip. Pages only —
  // API calls don't need it. Non-HttpOnly so the client can read it.
  if (!pathname.startsWith('/api/')) {
    const country = edgeCountry(request.headers);
    if (country && request.cookies.get(COUNTRY_COOKIE)?.value !== country) {
      response.cookies.set(COUNTRY_COOKIE, country, {
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
        sameSite: 'lax',
        secure: request.nextUrl.protocol === 'https:',
      });
    }
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
