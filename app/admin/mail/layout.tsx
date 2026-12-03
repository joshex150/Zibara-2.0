'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ArrowLeft, OctagonAlert } from 'lucide-react';
import PageLoadingState from '@/components/PageLoadingState';
import { mailApi } from '@/components/admin/mail/shared';

const TABS = [
  { href: '/admin/mail', label: 'Overview' },
  { href: '/admin/mail/campaigns', label: 'Campaigns' },
  { href: '/admin/mail/audience', label: 'Audience' },
  { href: '/admin/mail/templates', label: 'Templates' },
  { href: '/admin/mail/activity', label: 'Activity' },
  { href: '/admin/mail/settings', label: 'Settings' },
];

export default function AdminMailLayout({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/admin/login');
  }, [status, router]);

  // Worth saying on every tab: nothing will send until this is lifted.
  useEffect(() => {
    if (status !== 'authenticated') return;
    let active = true;
    mailApi<{ emergencyStop: boolean }>('/api/admin/mail/settings')
      .then(({ data }) => { if (active) setStopped(data.emergencyStop); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [status, pathname]);

  if (status !== 'authenticated') return <PageLoadingState label="Loading mail" />;

  const isActive = (href: string) => (href === '/admin/mail' ? pathname === href : pathname.startsWith(href));

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      {/* Long addresses and names wrap instead of pushing the page sideways. */}
      <div className="mx-auto w-full max-w-[1200px] px-4 py-6 [overflow-wrap:anywhere] md:px-8 md:py-10">
        <div className="mb-4 flex items-center gap-3">
          <Link href="/admin" aria-label="Back to dashboard" className="-m-2 p-2 text-zibara-cream/85 transition-colors hover:text-zibara-cream">
            <ArrowLeft size={18} strokeWidth={2} />
          </Link>
          <h1 className="text-lg font-bold uppercase tracking-[0.2em]">Mail</h1>
        </div>

        {/* Six tabs fit one row from tablet width up, and two rows of three on a phone. */}
        <nav aria-label="Mail sections" className="mb-5 grid grid-cols-3 border-b border-zibara-cream/10 md:mb-6 md:flex md:gap-1">
          {TABS.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={isActive(tab.href) ? 'page' : undefined}
              className={`whitespace-nowrap border-b-2 px-1 py-3 text-center text-[11px] font-semibold uppercase tracking-wider transition-colors md:px-4 md:py-2.5 md:text-xs ${isActive(tab.href) ? 'border-zibara-cream/50 text-zibara-cream' : 'border-transparent text-zibara-cream/85 hover:text-zibara-cream'}`}
            >
              {tab.label}
            </Link>
          ))}
        </nav>

        {stopped && (
          <div role="alert" className="mb-6 flex items-center gap-3 bg-zibara-blood px-4 py-3 text-sm font-semibold text-zibara-cream">
            <OctagonAlert size={18} className="shrink-0" />
            <span>Emergency stop is on. Nothing is being sent, and every email is held until you lift it in <Link href="/admin/mail/settings" className="underline">Settings</Link>.</span>
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
