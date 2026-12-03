'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import { StatusBadge, listClass, mailApi, sectionTitle } from '@/components/admin/mail/shared';

type TemplateRow = {
  key: string;
  group: string;
  name: string;
  description: string;
  enabled: boolean | null;
  customized: boolean;
};

const GROUPS: Array<{ key: string; title: string }> = [
  { key: 'order', title: 'Order updates' },
  { key: 'custom', title: 'Custom orders' },
  { key: 'newsletter', title: 'Newsletter' },
  { key: 'starter', title: 'Campaign starters' },
  { key: 'internal', title: 'Internal' },
];

export default function MailTemplatesPage() {
  const [templates, setTemplates] = useState<TemplateRow[] | null>(null);

  useEffect(() => {
    mailApi<TemplateRow[]>('/api/admin/mail/templates')
      .then(({ data }) => setTemplates(data))
      .catch((error: Error) => {
        toast.error(error.message);
        setTemplates([]);
      });
  }, []);

  if (!templates) return <PageLoadingState label="Loading templates" />;

  return (
    <div className="space-y-5">
      {GROUPS.map((group) => (
        <section key={group.key}>
          <h2 className={sectionTitle}>{group.title}</h2>
 <ul className={listClass}>
 {templates.filter((template) => template.group === group.key).map((template) => (
              <li key={template.key}>
                <Link href={`/admin/mail/templates/${template.key}`} className="flex items-center justify-between gap-3 px-3 py-3 transition-colors hover:bg-zibara-cream/5 md:px-4">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{template.name}</span>
                    <span className="block text-xs text-zibara-cream/85">{template.description}</span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    {template.customized && <StatusBadge status="scheduled" label="edited" />}
                    {template.enabled === false && <StatusBadge status="draft" label="off" />}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
