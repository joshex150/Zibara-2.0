'use client';

import React from 'react';
import { useData } from '@/context/DataContext';

import PolicyContent from '@/components/PolicyContent';
import { PRIVACY_POLICY_LINES, PRIVACY_POLICY_SUBTITLE, PRIVACY_POLICY_TITLE } from '@/lib/policyContent';

export default function PrivacyPage() {
  const { getContentValue } = useData();

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      <div className="max-w-[900px] mx-auto px-4 md:px-8 pb-16">
        <div className="mb-12 border-b border-zibara-cream/5 pb-8">
          <h1
            className="text-3xl md:text-4xl font-light uppercase tracking-[0.3em] text-center"
            style={{ fontFamily: 'var(--font-cormorant), serif' }}
          >
            {getContentValue('privacy_policy_title', PRIVACY_POLICY_TITLE)}
          </h1>
          <p className="mt-3 text-center text-[10px] font-mono text-zibara-cream/60 uppercase tracking-widest">
            {getContentValue('privacy_policy_subtitle', PRIVACY_POLICY_SUBTITLE)}
          </p>
        </div>

        <PolicyContent
          lines={getContentValue('privacy_policy_sections', PRIVACY_POLICY_LINES)}
          fallback={PRIVACY_POLICY_LINES}
        />
      </div>
    </div>
  );
}
