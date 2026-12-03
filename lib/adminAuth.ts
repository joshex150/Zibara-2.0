import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '@/lib/auth';
import connectDB from '@/lib/mongodb';
import Admin from '@/models/Admin';

export function hasTrustedAdminOrigin(request?: Request) {
  if (!request || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const expectedHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
  try { return !expectedHost || new URL(origin).host === expectedHost; }
  catch { return false; }
}

export async function requireAdmin(request?: Request) {
  if (!hasTrustedAdminOrigin(request)) {
    return NextResponse.json({ success: false, error: 'Untrusted request origin.' }, { status: 403 });
  }
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || !['admin', 'super_admin'].includes(session.user.role || '')) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  await connectDB();
  const activeAdmin = await Admin.exists({ _id: session.user.id, isActive: true });
  if (!activeAdmin) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  return null;
}

// Who did it, for the record kept on campaigns and order status changes.
export async function currentAdminEmail(): Promise<string | undefined> {
  const session = await getServerSession(authOptions);
  return session?.user?.email || undefined;
}
