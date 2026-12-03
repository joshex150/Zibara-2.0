import NextAuth from 'next-auth';
import { authOptions } from '@/lib/auth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { handleApiError } from '@/lib/api';

const handler = NextAuth(authOptions);

export { handler as GET };

export async function POST(request: Request, context: { params: Promise<{ nextauth: string[] }> }) {
  try {
    await enforceRateLimit(request, 'admin-auth', 10, 10 * 60_000);
    return handler(request, context);
  } catch (error) {
    return handleApiError(error, 'admin.auth.failed');
  }
}
