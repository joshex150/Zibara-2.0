import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET() {
  const startedAt = Date.now();
  try {
    await connectDB();
    await mongoose.connection.db?.admin().ping();
    return Response.json({ status: 'ok', database: 'available', responseTimeMs: Date.now() - startedAt }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('health.database_unavailable', { error: error instanceof Error ? error.message : String(error) });
    return Response.json({ status: 'degraded', database: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
