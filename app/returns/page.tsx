'use client';

import React from 'react';
import { Link } from 'next-view-transitions';
import { useData } from '@/context/DataContext';

import PolicyContent from '@/components/PolicyContent';
import { RETURNS_POLICY_LINES, RETURNS_POLICY_TITLE } from '@/lib/policyContent';

export default function ReturnsPage() {
  const { getContentValue } = useData();

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      <div className="max-w-[900px] mx-auto px-4 md:px-8 pb-16">
        <div className="mb-12 border-b border-zibara-cream/5 pb-8">
          <h1
            className="text-3xl md:text-4xl font-light uppercase tracking-[0.3em] text-center"
            style={{ fontFamily: 'var(--font-cormorant), serif' }}
          >
            {getContentValue('returns_policy_title', RETURNS_POLICY_TITLE)}
          </h1>
        </div>

        <PolicyContent
          lines={getContentValue('returns_policy_sections', RETURNS_POLICY_LINES)}
          fallback={RETURNS_POLICY_LINES}
        />

        <div className="text-center pt-10">
          <p className="mb-6 text-[11px] font-mono text-zibara-cream/70">Have questions about returns or exchanges?</p>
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
