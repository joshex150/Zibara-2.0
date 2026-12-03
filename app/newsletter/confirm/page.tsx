'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import PageLoadingState from '@/components/PageLoadingState';

function ConfirmContent() {
  const token = useSearchParams().get('token') || '';
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>(token ? 'idle' : 'error');
  const [message, setMessage] = useState(token ? '' : 'This confirmation link is missing its code.');

  const confirm = async () => {
    setState('working');
    try {
      const response = await fetch('/api/newsletter/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'We could not confirm your subscription.');
      setState('done');
    } catch (error) {
      setMessage((error as Error).message);
      setState('error');
    }
  };

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream flex items-center justify-center px-4 pt-28 pb-16" data-analytics-mask>
      <div className="max-w-md w-full text-center bg-zibara-cream/5 p-8">
        <h1 className="text-2xl font-bold uppercase tracking-[0.25em] mb-4">
          {state === 'done' ? "You're on the list" : state === 'error' ? 'Link not valid' : 'One more stitch'}
        </h1>
        {state === 'done' ? (
          <>
            <p className="text-sm opacity-80 mb-6">Thank you! Early access and special offers are on their way to your inbox.</p>
            <Link href="/shop" className="inline-block px-8 py-3 bg-zibara-crimson text-zibara-cream text-sm uppercase tracking-wider font-semibold hover:bg-zibara-blood transition-colors">Shop now</Link>
          </>
        ) : state === 'error' ? (
          <p className="text-sm opacity-80">{message} You can sign up again from the bottom of any page.</p>
        ) : (
          <>
            <p className="text-sm opacity-80 mb-6">Confirm that you would like updates, early access and special offers from ZIBARASTUDIO.</p>
            <button onClick={confirm} disabled={state === 'working'} className="px-8 py-3 bg-zibara-crimson text-zibara-cream text-sm uppercase tracking-wider font-semibold hover:bg-zibara-blood transition-colors disabled:opacity-50">
              {state === 'working' ? 'Confirming…' : 'Confirm my subscription'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default function NewsletterConfirmPage() {
  return (
    <Suspense fallback={<PageLoadingState label="Loading" />}>
      <ConfirmContent />
    </Suspense>
  );
}
