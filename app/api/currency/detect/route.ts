import { NextRequest, NextResponse } from 'next/server';
import { getCurrencyForCountry } from '@/lib/geoCurrency';

export const dynamic = 'force-dynamic';

function firstHeaderValue(value: string | null): string | null {
  return value?.split(',')[0]?.trim() || null;
}

function getClientIp(request: NextRequest): string | null {
  return (
    firstHeaderValue(request.headers.get('cf-connecting-ip')) ||
    firstHeaderValue(request.headers.get('x-real-ip')) ||
    firstHeaderValue(request.headers.get('x-forwarded-for'))
  );
}

function getEdgeCountry(request: NextRequest): string | null {
  const country =
    request.headers.get('cf-ipcountry') ||
    request.headers.get('x-vercel-ip-country') ||
    request.headers.get('x-nf-client-connection-country');

  if (!country || !/^[a-z]{2}$/i.test(country) || ['XX', 'T1'].includes(country.toUpperCase())) {
    return null;
  }

  return country.toUpperCase();
}

export async function GET(request: NextRequest) {
  try {
    let countryCode = getEdgeCountry(request);

    if (!countryCode) {
      const ip = getClientIp(request);
      const endpoint = ip
        ? `https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country_code`
        : 'https://ipwho.is/?fields=success,country_code';

      const response = await fetch(endpoint, {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success && typeof data.country_code === 'string') {
          countryCode = data.country_code.toUpperCase();
        }
      }
    }

    return NextResponse.json(
      {
        success: true,
        countryCode,
        currency: getCurrencyForCountry(countryCode),
      },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
    );
  } catch (error) {
    console.error('IP currency detection failed:', error);
    return NextResponse.json(
      { success: false, countryCode: null, currency: null },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
    );
  }
}
