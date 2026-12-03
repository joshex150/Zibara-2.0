import { NextResponse } from 'next/server';

// Public order creation is intentionally retired. Orders are created only from
// a server-priced checkout quote via /api/checkout/initialize.
export async function POST() {
  return NextResponse.json(
    { success: false, error: 'Direct order creation is disabled. Start checkout again.' },
    { status: 410 },
  );
}
