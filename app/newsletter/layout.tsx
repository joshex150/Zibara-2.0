import type { Metadata } from 'next';

// These pages only make sense with a personal link from an email.
export const metadata: Metadata = {
  title: 'Newsletter | ZIBARASTUDIO',
  robots: { index: false, follow: false },
};

export default function NewsletterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
