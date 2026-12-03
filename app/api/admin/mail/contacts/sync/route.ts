import { NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, success } from '@/lib/api';
import { syncContactsFromOrders } from '@/lib/mail/contacts';

// "Sync now" recomputes everything, which also corrects any stats that drifted.
// It only reads orders and never sends anything.
export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    return success(await syncContactsFromOrders({ full: true }));
  } catch (error) { return handleApiError(error, 'admin.mail.contact_sync_failed'); }
}
