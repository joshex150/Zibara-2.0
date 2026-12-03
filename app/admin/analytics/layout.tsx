'use client';

import { Suspense, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ArrowLeft } from 'lucide-react';
import PageLoadingState from '@/components/PageLoadingState';
import { FilterBar, useReportHref } from '@/components/admin/analytics/ui';

const TABS = [
  { href: '/admin/analytics', label: 'Overview' },
  { href: '/admin/analytics/live', label: 'Live' },
  { href: '/admin/analytics/sources', label: 'Sources' },
  { href: '/admin/analytics/products', label: 'Products' },
  { href: '/admin/analytics/pages', label: 'Pages' },
  { href: '/admin/analytics/funnel', label: 'Funnel' },
  { href: '/admin/analytics/visitors', label: 'Visitors' },
  { href: '/admin/analytics/sessions', label: 'Sessions' },
  { href: '/admin/analytics/settings', label: 'Settings' },
];
// Live is always "now", and Settings and a single visit aren't scoped by a period.
const UNFILTERED = [/^\/admin\/analytics\/live/, /^\/admin\/analytics\/settings/, /^\/admin\/analytics\/sessions\/[^/]+$/];

function Tabs() {
  const pathname = usePathname();
  const href = useReportHref();
  const isActive = (tab: string) => (tab === '/admin/analytics' ? pathname === tab : pathname.startsWith(tab));
  return (
    <nav aria-label="Analytics sections" className="mb-5 grid grid-cols-3 border-b border-zibara-cream/10 md:mb-6 md:grid-cols-9 lg:flex lg:gap-1">
      {TABS.map((tab) => (
        <Link
          key={tab.href}
          href={href(tab.href)}
          aria-current={isActive(tab.href) ? 'page' : undefined}
          className={`whitespace-nowrap border-b-2 px-1 py-3 text-center text-[11px] font-semibold uppercase tracking-wider transition-colors lg:px-4 lg:py-2.5 lg:text-xs ${isActive(tab.href) ? 'border-zibara-cream/50 text-zibara-cream' : 'border-transparent text-zibara-cream/85 hover:text-zibara-cream'}`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export default function AdminAnalyticsLayout({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/admin/login');
  }, [status, router]);

  if (status !== 'authenticated') return <PageLoadingState label="Loading analytics" />;

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      {/* Long page addresses and names wrap instead of pushing the page sideways. */}
      <div className="mx-auto w-full max-w-[1200px] px-4 py-6 [overflow-wrap:anywhere] md:px-8 md:py-10">
        <div className="mb-4 flex items-center gap-3">
          <Link href="/admin" aria-label="Back to dashboard" className="-m-2 p-2 text-zibara-cream/85 transition-colors hover:text-zibara-cream">
            <ArrowLeft size={18} strokeWidth={2} />
          </Link>
          <h1 className="text-lg font-bold uppercase tracking-[0.2em]">Analytics</h1>
        </div>
        <Suspense fallback={<PageLoadingState label="Loading analytics" />}>
          <Tabs />
          {!UNFILTERED.some((pattern) => pattern.test(pathname)) && <FilterBar />}
          {children}
        </Suspense>
      </div>
    </div>
  );
}
