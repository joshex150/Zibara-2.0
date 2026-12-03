import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import AdminLoginForm from './AdminLoginForm';

// Checking the session on the server means an already-authenticated visitor
// is redirected before any HTML reaches the browser — no loader, no flash
// of a near-empty page while a client-side session check resolves.
export default async function AdminLoginPage() {
  const session = await getServerSession(authOptions);
  if (session?.user) redirect('/admin');
  return <AdminLoginForm />;
}
