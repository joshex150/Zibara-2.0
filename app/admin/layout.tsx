'use client';

import { SessionProvider } from 'next-auth/react';

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SessionProvider>
      {/* data-admin scopes the admin form-control styles in globals.css. */}
      <div data-admin className="contents">
        {children}
      </div>
    </SessionProvider>
  );
}
