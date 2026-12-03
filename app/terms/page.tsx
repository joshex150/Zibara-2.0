'use client';

import React from 'react';
import { useData } from '@/context/DataContext';

import PolicyContent from '@/components/PolicyContent';
import { TERMS_LINES, TERMS_SUBTITLE, TERMS_TITLE } from '@/lib/policyContent';

export default function TermsPage() {
  const { getContentValue } = useData();

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      <div className="max-w-[900px] mx-auto px-4 md:px-8 pb-16">
        <div className="mb-12 border-b border-zibara-cream/5 pb-8">
          <h1
            className="text-3xl md:text-4xl font-light uppercase tracking-[0.3em] text-center"
            style={{ fontFamily: 'var(--font-cormorant), serif' }}
          >
            {getContentValue('terms_title', TERMS_TITLE)}
          </h1>
          <p className="mt-3 text-center text-[10px] font-mono text-zibara-cream/60 uppercase tracking-widest">
            {getContentValue('terms_subtitle', TERMS_SUBTITLE)}
          </p>
        </div>

        <PolicyContent
          lines={getContentValue('terms_sections', TERMS_LINES)}
          fallback={TERMS_LINES}
        />
      </div>
    </div>
  );
}
