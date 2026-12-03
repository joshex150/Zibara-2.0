'use client';

import React from 'react';
import { Link } from 'next-view-transitions';
import { useData } from '@/context/DataContext';
import { useCurrency } from '@/context/CurrencyContext';
import PolicyContent from '@/components/PolicyContent';
import { SHIPPING_POLICY_LINES, SHIPPING_POLICY_TITLE } from '@/lib/policyContent';

export default function ShippingPage() {
  const { getContentValue, commerce } = useData();
  const { formatPrice } = useCurrency();
  // Live rates from the server snapshot, so the page never shows "Loading…".
  const tokens = {
    nigeria_shipping_fee: commerce ? formatPrice(commerce.nigeriaShippingFee) : '—',
    nigeria_free_shipping: commerce
      ? (commerce.nigeriaFreeShippingThreshold ? `On orders over ${formatPrice(commerce.nigeriaFreeShippingThreshold)}` : 'Not currently offered')
      : '—',
    international_shipping_fee: commerce ? formatPrice(commerce.internationalShippingFee) : '—',
  };

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      <div className="max-w-[900px] mx-auto px-4 md:px-8 pb-16">
        <div className="mb-12 border-b border-zibara-cream/5 pb-8">
          <h1
            className="text-3xl md:text-4xl font-light uppercase tracking-[0.3em] text-center"
            style={{ fontFamily: 'var(--font-cormorant), serif' }}
          >
            {getContentValue('shipping_policy_title', SHIPPING_POLICY_TITLE)}
          </h1>
        </div>

        <PolicyContent
          lines={getContentValue('shipping_policy_sections', SHIPPING_POLICY_LINES)}
          fallback={SHIPPING_POLICY_LINES} tokens={tokens}
        />

        <div className="text-center pt-10">
          <p className="mb-6 text-[11px] font-mono text-zibara-cream/70">Have questions about shipping? We're here to help.</p>
          <Link
            href="/contact"
            className="inline-block px-10 py-3 border border-zibara-cream/35 text-[10px] uppercase tracking-[0.4em] font-mono text-zibara-cream/80 hover:bg-zibara-cream hover:text-zibara-black transition-[background-color,color] duration-300"
          >
            Contact Us
          </Link>
        </div>
      </div>
    </div>
  );
}
