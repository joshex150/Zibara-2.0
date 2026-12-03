import { redirect } from 'next/navigation';

// Email templates moved into the Mail section.
export default function AdminEmailTemplatesPage() {
  redirect('/admin/mail/templates');
}
