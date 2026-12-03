import type { Metadata } from "next";
import { Suspense } from "react";
import { Cormorant, Cormorant_Garamond, Space_Mono } from "next/font/google";
import { ViewTransitions } from "next-view-transitions";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import NoticePopup from "@/components/NoticePopup";
import RouteScrollReset from "@/components/RouteScrollReset";
import RouteHistoryTracker from "@/components/RouteHistoryTracker";
import ScrollTriggerRefresh from "@/components/ScrollTriggerRefresh";
import AnalyticsTracker from "@/components/analytics/AnalyticsTracker";
import ConsentBanner from "@/components/analytics/ConsentBanner";
import Toastie from "@/components/toastie/Toastie";
import { CartProvider } from "@/context/CartContext";
import { DataProvider } from "@/context/DataContext";
import type { InitialPublicData } from "@/context/DataContext";
import { CurrencyProvider } from "@/context/CurrencyContext";
import type { Currency } from "@/context/CurrencyContext";
import { getInitialPublicData } from "@/lib/publicData";
import { resolveFrameStyle } from "@/lib/frameStyles";
import {
  BRAND_ICON,
  DEFAULT_DESCRIPTION,
  DEFAULT_OG_IMAGE,
  DEFAULT_TITLE,
  SITE_NAME,
  SITE_URL,
} from "@/lib/seo";

const cormorant = Cormorant({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
  display: 'swap',
});

const cormorantGaramond = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant-garamond',
  display: 'swap',
});

const spaceMono = Space_Mono({
  subsets: ['latin'],
  weight: ['400', '700'],
  style: ['normal', 'italic'],
  variable: '--font-space-mono',
  display: 'swap',
});

type LayoutData = InitialPublicData & { currencies?: Currency[] };

async function loadInitialData(): Promise<LayoutData | null> {
  try {
    return await getInitialPublicData() as LayoutData;
  } catch {
    // The client providers keep a first-run fallback when the database is unavailable.
    return null;
  }
}

function siteContentText(data: LayoutData | null, key: string): string | null {
  const entry = data?.siteContent?.find((item) => item.key === key);
  return typeof entry?.value === 'string' && entry.value.trim() ? entry.value.trim() : null;
}

export async function generateMetadata(): Promise<Metadata> {
  const data = await loadInitialData();
  const title = siteContentText(data, 'seo_default_title') || DEFAULT_TITLE;
  const description = siteContentText(data, 'seo_default_description') || DEFAULT_DESCRIPTION;

  return {
    metadataBase: new URL(SITE_URL),
    applicationName: SITE_NAME,
    creator: SITE_NAME,
    publisher: SITE_NAME,
    category: 'fashion',
    title: {
      default: title,
      template: `%s | ${SITE_NAME}`,
    },
    description,
    keywords: [
      'Zibara',
      'ZibaraStudio',
      'Afro-futurism',
      'luxury fashion Nigeria',
      'Lagos fashion',
      'editorial fashion',
      'intentional design',
    ],
    icons: {
      icon: [
        { url: '/favicon.ico', sizes: 'any' },
        { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
        { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
        { url: '/favicon-48x48.png', sizes: '48x48', type: 'image/png' },
        { url: BRAND_ICON, sizes: '512x512', type: 'image/png' },
      ],
      apple: '/apple-icon.png',
    },
    openGraph: {
      type: 'website',
      url: SITE_URL,
      siteName: SITE_NAME,
      title,
      description,
      locale: 'en_US',
      images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [DEFAULT_OG_IMAGE],
    },
    appleWebApp: {
      capable: true,
      title: SITE_NAME,
      statusBarStyle: 'black-translucent',
    },
    formatDetection: {
      telephone: false,
    },
    manifest: '/site.webmanifest',
  };
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#030303',
  maximumScale: 1,
  userScalable: false,
};

const organizationJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: SITE_NAME,
  url: SITE_URL,
  logo: `${SITE_URL}${BRAND_ICON}`,
  image: `${SITE_URL}${BRAND_ICON}`,
};

const websiteJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: SITE_NAME,
  url: SITE_URL,
  potentialAction: {
    '@type': 'SearchAction',
    target: `${SITE_URL}/shop?q={search_term_string}`,
    'query-input': 'required name=search_term_string',
  },
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const initialData = await loadInitialData();
  // The chosen carved frame is part of the first paint of every product grid,
  // so its art is fetched alongside the page rather than discovered later.
  const frameStyle = resolveFrameStyle(initialData?.siteContent?.find((item) => item.key === 'display_museum_frames')?.value);
  const frameArt = frameStyle?.kind === 'carved' ? frameStyle.srcSm : null;

  return (
    <ViewTransitions>
      <html
        lang="en"
        className={`${cormorant.variable} ${cormorantGaramond.variable} ${spaceMono.variable}`}
        data-scroll-behavior="smooth"
      >
        <head>
          {frameArt && <link rel="preload" as="image" href={frameArt} type="image/webp" />}
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
          />
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
          />
        </head>
        <body className="flex min-h-screen min-h-[100svh] flex-col antialiased bg-zibara-black text-zibara-cream">
          <a href="#main" className="skip-to-content">Skip to content</a>
          <DataProvider initialData={initialData}>
            <CurrencyProvider initialCurrencies={initialData?.currencies}>
              <CartProvider>
                <Header />
                <RouteScrollReset />
                <RouteHistoryTracker />
                <ScrollTriggerRefresh />
                <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
                  {children}
                </main>
                <Footer />
                <NoticePopup />
                <ConsentBanner />
                {/* It reads the query string, which only exists in the browser. */}
                <Suspense fallback={null}><AnalyticsTracker /></Suspense>
                <Toastie />
              </CartProvider>
            </CurrencyProvider>
          </DataProvider>
        </body>
      </html>
    </ViewTransitions>
  );
}
