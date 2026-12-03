'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useReportWebVitals } from 'next/web-vitals';
import { recordVital, startAnalytics, trackPageview } from '@/lib/analytics/client/tracker';

export default function AnalyticsTracker() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  // Starts on the first shop page, so a visit that began in the admin is
  // still tracked once it moves on to the shop.
  useEffect(() => {
    if (pathname.startsWith('/admin')) return;
    startAnalytics();
    trackPageview(pathname, search);
  }, [pathname, search]);
  useReportWebVitals((metric) => recordVital(metric.name, metric.value));

  return null;
}
