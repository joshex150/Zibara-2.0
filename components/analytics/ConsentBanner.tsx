'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { consentState, onConsentChange, openConsentChoices, setConsent } from '@/lib/analytics/client/tracker';

const closed = { open: false, choice: null, asking: false } as const;
let snapshot: ReturnType<typeof consentState> = closed;
// useSyncExternalStore needs the same object back until something changes.
const read = () => {
  const next = consentState();
  if (next.open !== snapshot.open || next.choice !== snapshot.choice || next.asking !== snapshot.asking) snapshot = next;
  return snapshot;
};
const useConsent = () => useSyncExternalStore(onConsentChange, read, () => closed);

/** Asks once whether a visitor may be remembered and their visits recorded. */
export default function ConsentBanner() {
  const { open } = useConsent();
  if (!open) return null;
  return (
    <div role="dialog" aria-labelledby="consent-title" aria-describedby="consent-text" className="fixed inset-x-0 bottom-0 z-[60] p-3 sm:bottom-6 sm:left-6 sm:right-auto sm:max-w-sm sm:p-0 animate-fadeIn">
      <div className="border border-zibara-cream/15 bg-zibara-deep/95 p-5 text-zibara-cream shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)] backdrop-blur-sm">
        <p id="consent-title" className="text-[10px] font-mono uppercase tracking-[0.35em] text-zibara-cream/70">Help us refine the studio</p>
        <p id="consent-text" className="mt-3 text-[12px] font-mono leading-relaxed text-zibara-cream/80">
          With your OK, we use cookies and other trackers to see how the site is used.{' '}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-zibara-cream">Privacy policy</Link>
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setConsent('denied')} className="h-11 border border-zibara-cream/25 text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-cream/75 transition-colors hover:border-zibara-cream/55 hover:text-zibara-cream">No thanks</button>
          <button type="button" onClick={() => setConsent('granted')} className="h-11 bg-zibara-cream text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-black transition-colors hover:bg-zibara-white">Accept</button>
        </div>
      </div>
    </div>
  );
}

/** Lets a visitor change their answer later, as they're entitled to. Shown only when the banner is on. */
export function PrivacyChoicesLink({ className = '' }: { className?: string }) {
  const { asking } = useConsent();
  if (!asking) return null;
  return <button type="button" onClick={openConsentChoices} className={className}>Privacy choices</button>;
}
