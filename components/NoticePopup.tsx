'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Link } from 'next-view-transitions';
import { track } from '@/lib/analytics/client/tracker';
import { lockPageScroll } from '@/lib/scrollLock';

interface PopupData {
  enabled: boolean; title: string; message: string; showButton: boolean;
  buttonText: string; buttonLink: string; showOnce: boolean; revision: number; mode?: 'notice' | 'newsletter';
}

// Dismissals are keyed by the popup's revision, which the admin bumps on every
// edit — so a changed popup shows again, and an unchanged one stays dismissed.
const keyFor = (popup: PopupData) => `zibara_popup_dismissed_v${popup.revision}`;

// One request per page load, shared by every mount (StrictMode, remounts).
let popupRequest: Promise<PopupData | null> | null = null;

function loadPopup() {
  if (!popupRequest) {
    popupRequest = fetch('/api/popup')
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok || !result.success || !result.popup) return null;
        return result.popup as PopupData;
      })
      .catch((error) => {
        popupRequest = null;
        throw error;
      });
  }
  return popupRequest;
}

function readDismissed(popup: PopupData): boolean {
  try {
    const storage = popup.showOnce ? localStorage : sessionStorage;
    return storage.getItem(keyFor(popup)) === 'true';
  } catch {
    return false;
  }
}

function writeDismissed(popup: PopupData) {
  try {
    const storage = popup.showOnce ? localStorage : sessionStorage;
    storage.setItem(keyFor(popup), 'true');
  } catch {
    // Storage unavailable (private mode) — the popup simply shows again.
  }
}

// The preloader owns the first seconds of a fresh home-page visit; the popup
// waits for it to finish instead of stacking on top of it.
function whenPreloaderGone(callback: () => void): () => void {
  if (!document.getElementById('zibara-preloader')) {
    callback();
    return () => undefined;
  }
  const observer = new MutationObserver(() => {
    if (document.getElementById('zibara-preloader')) return;
    observer.disconnect();
    callback();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}

function PopupSignup({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle');
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setState('working');
    setError('');
    try {
      const response = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, website, source: 'popup' }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Please try again.');
      setState('done');
      track('newsletter_signup', { location: 'popup' });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Please try again.');
      setState('idle');
    }
  };

  if (state === 'done') {
    return (
      <div role="status">
        <p className="mb-5 text-[12px] font-mono leading-relaxed text-zibara-cream/80">
          You&apos;re in. If you&apos;re new here, check your inbox to confirm.
        </p>
        <button onClick={onDone} className="text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-cream/70 underline underline-offset-4 hover:text-zibara-cream">
          Close
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4 text-left">
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(event) => setWebsite(event.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" />
      <input
        type="email"
        required
        aria-label="Email address for newsletter"
        placeholder="your@email.com"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="w-full border-b border-zibara-cream/40 bg-transparent pb-2 text-[13px] font-mono text-zibara-cream placeholder:text-zibara-cream/40 focus:border-zibara-cream/80 focus:outline-none"
      />
      <button
        type="submit"
        disabled={state === 'working'}
        className="w-full bg-zibara-cream py-3 text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-black transition-colors hover:bg-zibara-white disabled:opacity-50"
      >
        {state === 'working' ? 'Joining…' : 'Subscribe'}
      </button>
      {error && <p role="alert" className="text-[11px] font-mono text-zibara-gold">{error}</p>}
      <p className="text-[10px] font-mono text-zibara-cream/45">You can unsubscribe at any time.</p>
    </form>
  );
}

export default function NoticePopup() {
  const [isVisible, setIsVisible] = useState(false);
  const [popup, setPopup] = useState<PopupData | null>(null);

  useEffect(() => {
    let active = true;
    loadPopup()
      .then((next) => { if (active && next) setPopup(next); })
      .catch((error) => console.error('Error fetching popup:', error));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    // Never over a page the admin is viewing as a heatmap.
    if (!popup?.enabled || window.self !== window.top) return;
    if (readDismissed(popup)) return;
    let timer = 0;
    const stopWaiting = whenPreloaderGone(() => {
      timer = window.setTimeout(() => setIsVisible(true), 1500);
    });
    return () => {
      stopWaiting();
      window.clearTimeout(timer);
    };
  }, [popup]);

  const handleClose = useCallback(() => {
    setIsVisible(false);
    if (popup) writeDismissed(popup);
  }, [popup]);

  useEffect(() => {
    if (!isVisible) return;
    const unlock = lockPageScroll();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') handleClose(); };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      unlock();
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [handleClose, isVisible]);

  if (!isVisible || !popup?.enabled) return null;
  const buttonClass = 'inline-block px-8 py-3 bg-zibara-crimson text-zibara-cream text-[11px] uppercase tracking-[0.28em] font-mono hover:bg-zibara-blood transition-colors';
  const externalLink = /^https?:\/\//i.test(popup.buttonLink);

  return (
    <>
      <div className="fixed inset-0 z-[100] bg-zibara-black/75 backdrop-blur-[2px] animate-fadeIn" onClick={handleClose} aria-hidden="true" />
      <div className="fixed inset-0 z-[101] flex items-center justify-center p-4 pointer-events-none">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="notice-popup-title"
          aria-describedby="notice-popup-message"
          className="relative w-full max-w-md p-6 md:p-8 pointer-events-auto animate-scaleIn bg-zibara-deep text-zibara-cream"
          style={{
            border: '1px solid rgba(239,239,201,0.14)',
            boxShadow: '0 0 0 1px rgba(201,169,110,0.12), 0 25px 50px -12px rgba(0, 0, 0, 0.45)',
          }}
        >
          <button
            onClick={handleClose}
            className="absolute top-4 right-4 p-1 text-zibara-cream/45 hover:text-zibara-cream transition-colors"
            aria-label="Close popup"
          >
            <X size={22} />
          </button>

          <div className="text-center pt-4">
            <h2
              id="notice-popup-title"
              className="text-xl md:text-2xl font-light uppercase tracking-[0.28em] mb-4 text-zibara-cream"
              style={{ fontFamily: 'var(--font-cormorant), serif' }}
            >
              {popup.title}
            </h2>

            <p id="notice-popup-message" className="text-[12px] md:text-[13px] text-zibara-cream/72 leading-relaxed mb-6 whitespace-pre-line font-mono">
              {popup.message}
            </p>

            {popup.mode === 'newsletter'
              ? <PopupSignup onDone={handleClose} />
              : popup.showButton && popup.buttonText && popup.buttonLink && (externalLink
                ? <a href={popup.buttonLink} onClick={handleClose} className={buttonClass}>{popup.buttonText}</a>
                : <Link href={popup.buttonLink} onClick={handleClose} className={buttonClass}>{popup.buttonText}</Link>)}
          </div>
        </div>
      </div>
    </>
  );
}
