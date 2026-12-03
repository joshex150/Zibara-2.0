'use client';

import React, { useState } from 'react';
import { Link } from 'next-view-transitions';
import { usePathname } from 'next/navigation';
import { useData } from '@/context/DataContext';
import { useCurrency, Currency } from '@/context/CurrencyContext';
import { PrivacyChoicesLink } from '@/components/analytics/ConsentBanner';
import { track } from '@/lib/analytics/client/tracker';

type FooterLink = { href: string; label: string };
type FooterLinks = { shop: FooterLink[]; about: FooterLink[]; help: FooterLink[] };

const DEFAULT_FOOTER_LINKS: FooterLinks = {
  shop: [
    { href: '/shop', label: 'All Pieces' },
    { href: '/collections', label: 'Collections' },
    { href: '/categories', label: 'Categories' },
    { href: '/custom-order', label: 'Custom Order' },
  ],
  about: [
    { href: '/about', label: 'About Zibara' },
    { href: '/size-guide', label: 'Size Guide' },
    { href: '/shipping', label: 'Shipping' },
    { href: '/returns', label: 'Returns' },
    { href: '/order-tracking', label: 'Track Order' },
    { href: '/contact', label: 'Contact' },
  ],
  help: [
    { href: '/privacy', label: 'Privacy' },
    { href: '/terms', label: 'Terms' },
    { href: '/admin/login', label: 'Owner' },
  ],
};

function isLinkList(value: unknown): value is FooterLink[] {
  return Array.isArray(value) && value.every((link) => (
    link && typeof link === 'object' && typeof link.href === 'string' && typeof link.label === 'string'
  ));
}

function resolveFooterLinks(value: unknown): FooterLinks {
  const candidate = value as Partial<FooterLinks> | null;
  return {
    shop: isLinkList(candidate?.shop) ? candidate.shop : DEFAULT_FOOTER_LINKS.shop,
    about: isLinkList(candidate?.about) ? candidate.about : DEFAULT_FOOTER_LINKS.about,
    help: isLinkList(candidate?.help) ? candidate.help : DEFAULT_FOOTER_LINKS.help,
  };
}

export default function Footer() {
  const pathname = usePathname();
  const { getContentValue } = useData();
  const { selectedCurrency, setSelectedCurrency, currencies } = useCurrency();

  const [email, setEmail] = useState('');
  // Hidden from people. A bot filling it in gets a normal answer and no signup.
  const [website, setWebsite] = useState('');
  const [subscribing, setSubscribing] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [subscribeError, setSubscribeError] = useState('');

  const instagramUrl = getContentValue('contact_instagram', 'https://instagram.com/zibarastudio');
  const tiktokUrl = getContentValue('contact_tiktok', 'https://tiktok.com/@zibarastudio');
  const footerLinks = resolveFooterLinks(getContentValue('footer_links', DEFAULT_FOOTER_LINKS));

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || subscribing) return;
    setSubscribing(true);
    setSubscribeError('');
    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, website, source: 'footer' }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) throw new Error(result.error || 'Please try again.');
      setSubscribed(true);
      setEmail('');
      track('newsletter_signup', { location: 'footer' });
    } catch (error) {
      setSubscribeError(error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setSubscribing(false);
    }
  };

  return (
    <footer className="shrink-0 bg-zibara-deep border-t border-zibara-cream/5 pt-20 pb-8">
      <div className="max-w-[1400px] mx-auto px-6 md:px-8">

        {/* Top: marquee tagline — hidden on home page (it has its own marquee) */}
        {pathname !== '/' && (
          <div className="overflow-hidden mb-16 border-y border-zibara-cream/5 py-5" aria-hidden="true">
            <div className="marquee-track">
              {Array(8).fill(getContentValue('footer_marquee', 'FOR NIGHTS THAT MATTER · FOR THE WOMAN WHO ARRIVES COMPOSED · ELEGANCE BEFORE THE WORLD SEES YOU · ')).map((t: string, i: number) => (
                <span key={i} className="text-[10px] tracking-[0.4em] uppercase font-mono text-zibara-cream/70 mr-8 whitespace-nowrap">
                  {t}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Main grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-10 mb-16">

          {/* Brand */}
          <div className="col-span-2 md:col-span-1">
            <Link href="/">
              <span
                className="text-xl tracking-[0.2em] uppercase font-light text-zibara-cream/80 hover:text-zibara-cream transition-colors"
                style={{ fontFamily: 'var(--font-cormorant), serif' }}
              >
                ZIBARASTUDIO
              </span>
            </Link>
            <p className="mt-4 text-[11px] font-mono text-zibara-cream/65 leading-relaxed max-w-[200px]">
              {getContentValue('footer_brand_formula', '(African Influence) + (Future Thinking) + (Intentional Design) − (Noise)')}
            </p>
            <div className="flex gap-5 mt-6">
              <a href={instagramUrl} target="_blank" rel="noopener noreferrer" aria-label="Instagram"
                className="text-[10px] tracking-widest uppercase font-mono text-zibara-cream/55 hover:text-zibara-cream transition-colors">
                IG
              </a>
              <a href={tiktokUrl} target="_blank" rel="noopener noreferrer" aria-label="TikTok"
                className="text-[10px] tracking-widest uppercase font-mono text-zibara-cream/55 hover:text-zibara-cream transition-colors">
                TK
              </a>
            </div>
          </div>

          {/* Shop */}
          <div>
            <p className="text-[10px] tracking-[0.3em] uppercase font-mono text-zibara-cream/60 mb-5">
              {getContentValue('footer_shop_heading', 'Collection')}
            </p>
            <ul className="space-y-3">
              {footerLinks.shop.map((l) => (
                <li key={`${l.href}-${l.label}`}>
                  <Link href={l.href} className="text-[11px] font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors tracking-wide">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Info */}
          <div>
            <p className="text-[10px] tracking-[0.3em] uppercase font-mono text-zibara-cream/60 mb-5">
              {getContentValue('footer_about_heading', 'Info')}
            </p>
            <ul className="space-y-3">
              {footerLinks.about.map((l) => (
                <li key={`${l.href}-${l.label}`}>
                  <Link href={l.href} className="text-[11px] font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors tracking-wide">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Newsletter */}
          <div className="col-span-2 md:col-span-1">
            <p className="text-[10px] tracking-[0.3em] uppercase font-mono text-zibara-cream/60 mb-5">
              {getContentValue('footer_connect_heading', 'Newsletter')}
            </p>
            {subscribed ? (
              <p role="status" className="text-[11px] font-mono text-zibara-cream/72 leading-relaxed" data-testid="newsletter-success">
                {getContentValue('footer_newsletter_success', "You're in. If you're new here, check your inbox to confirm.")}
              </p>
            ) : (
              <form onSubmit={handleSubscribe} className="space-y-3">
                <p className="text-[11px] font-mono text-zibara-cream/65 leading-relaxed">
                  {getContentValue('footer_newsletter_copy', 'First access to new collections and private events.')}
                </p>
                <input
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  className="absolute -left-[9999px] h-0 w-0 opacity-0"
                />
                <div className="flex border-b border-zibara-cream/40 pb-1 focus-within:border-zibara-cream/70 transition-colors">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={getContentValue('footer_newsletter_placeholder', 'your@email.com')}
                    aria-label="Email address for newsletter"
                    className="min-w-0 flex-1 text-[11px] font-mono text-zibara-cream placeholder:text-zibara-cream/45 bg-transparent focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={subscribing}
                    aria-label={getContentValue('footer_newsletter_button', 'Subscribe')}
                    className="w-6 shrink-0 text-[10px] tracking-widest uppercase font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors ml-3 disabled:opacity-50"
                  >
                    {subscribing ? '…' : '→'}
                  </button>
                </div>
                {subscribeError && (
                  <p role="alert" className="text-[10px] font-mono text-zibara-gold">{subscribeError}</p>
                )}
                <p className="text-[10px] font-mono text-zibara-cream/45 leading-relaxed">
                  {getContentValue('footer_newsletter_privacy', 'You can unsubscribe at any time.')}{' '}
                  <Link href="/privacy" className="underline underline-offset-2 hover:text-zibara-cream/70">Privacy</Link>
                </p>
              </form>
            )}

            {/* Currency selector — rendered from the server snapshot, so it
                never pops in after hydration. */}
            {currencies.length > 0 && (
              <div className="mt-8">
                <label htmlFor="footer-currency" className="block text-[10px] tracking-[0.3em] uppercase font-mono text-zibara-cream/60 mb-3">
                  {getContentValue('footer_currency_label', 'Currency')}
                </label>
                <select
                  id="footer-currency"
                  value={selectedCurrency || currencies[0]?.code}
                  onChange={(e) => setSelectedCurrency(e.target.value)}
                  className="min-w-[7.5rem] pr-7 text-[11px] font-mono text-zibara-cream/65 bg-transparent cursor-pointer hover:text-zibara-cream transition-colors"
                >
                  {currencies.map((c: Currency) => (
                    <option key={c.code} value={c.code} className="bg-zibara-deep text-zibara-cream">
                      {c.code} — {c.symbol}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Bottom bar */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3 pt-6 border-t border-zibara-cream/5">
          <p className="text-[10px] tracking-widest font-mono text-zibara-cream/60 uppercase">
            {getContentValue('footer_copyright', '© 2026 ZIBARASTUDIO. All rights reserved.')}
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {footerLinks.help.map((l) => (
              <Link key={`${l.href}-${l.label}`} href={l.href}
                className="text-[10px] tracking-widest font-mono text-zibara-cream/60 hover:text-zibara-cream/80 transition-colors uppercase">
                {l.label}
              </Link>
            ))}
            <PrivacyChoicesLink className="text-[10px] tracking-widest font-mono text-zibara-cream/60 hover:text-zibara-cream/80 transition-colors uppercase" />
          </div>
        </div>
      </div>
    </footer>
  );
}
