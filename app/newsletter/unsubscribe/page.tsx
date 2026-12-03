'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import PageLoadingState from '@/components/PageLoadingState';

type Step = 'idle' | 'working' | 'unsubscribed' | 'resubscribed' | 'error';

function UnsubscribeContent() {
  const token = useSearchParams().get('token') || '';
  const [step, setStep] = useState<Step>(token ? 'idle' : 'error');
  const [message, setMessage] = useState(token ? '' : 'This link is missing its code.');

  const send = async (path: string, next: Step) => {
    setStep('working');
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Something went wrong. Please try again.');
      setStep(next);
    } catch (error) {
      setMessage((error as Error).message);
      setStep('error');
    }
  };

  const button = 'px-8 py-3 bg-zibara-crimson text-zibara-cream text-sm uppercase tracking-wider font-semibold  hover:bg-zibara-blood transition-colors disabled:opacity-50';

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream flex items-center justify-center px-4 pt-28 pb-16" data-analytics-mask>
      <div className="max-w-md w-full text-center bg-zibara-cream/5 p-8">
        {step === 'unsubscribed' ? (
          <>
            <h1 className="text-2xl font-bold uppercase tracking-[0.25em] mb-4">You're unsubscribed</h1>
            <p className="text-sm opacity-80 mb-6">You won't get any more newsletters from us. We'll still email you about orders you place.</p>
            <button onClick={() => send('/api/newsletter/resubscribe', 'resubscribed')} className="text-sm underline hover:opacity-70">Changed your mind? Subscribe again</button>
          </>
        ) : step === 'resubscribed' ? (
          <>
            <h1 className="text-2xl font-bold uppercase tracking-[0.25em] mb-4">Welcome back</h1>
            <p className="text-sm opacity-80">You're back on the list. It's good to have you.</p>
          </>
        ) : step === 'error' ? (
          <>
            <h1 className="text-2xl font-bold uppercase tracking-[0.25em] mb-4">Link not valid</h1>
            <p className="text-sm opacity-80">{message} To unsubscribe, use the link in any of our emails, or contact us and we'll do it for you.</p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-bold uppercase tracking-[0.25em] mb-4">Unsubscribe</h1>
            <p className="text-sm opacity-80 mb-6">Stop receiving newsletters and offers from ZIBARASTUDIO? You'll still get emails about orders you place.</p>
            <button onClick={() => send('/api/newsletter/unsubscribe', 'unsubscribed')} disabled={step === 'working'} className={button}>
 {step === 'working' ? 'Working…' : 'Unsubscribe me'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default function NewsletterUnsubscribePage() {
  return (
    <Suspense fallback={<PageLoadingState label="Loading" />}>
      <UnsubscribeContent />
    </Suspense>
  );
}
