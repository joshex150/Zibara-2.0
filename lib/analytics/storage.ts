import mongoose from 'mongoose';
import AnalyticsRecording from '@/models/AnalyticsRecording';
import type { AnalyticsSettingsRecord } from '@/lib/analytics/settings';

// Summing every recording on each upload would cost more than the upload, so
// the total is refreshed every few minutes and grown by each piece in between.
const REFRESH_MS = 5 * 60_000;
let usage: { at: number; bytes: number } | null = null;

export async function replayBytesUsed(fresh = false): Promise<number> {
  if (!fresh && usage && Date.now() - usage.at < REFRESH_MS) return usage.bytes;
  const [total] = await AnalyticsRecording.aggregate([{ $group: { _id: null, bytes: { $sum: '$size' } } }]);
  usage = { at: Date.now(), bytes: Number(total?.bytes || 0) };
  return usage.bytes;
}

export function countReplayBytes(bytes: number) {
  if (usage) usage.bytes += bytes;
}

export async function replayStorageFull(settings: AnalyticsSettingsRecord) {
  return (await replayBytesUsed()) >= settings.replayStorageMb * 1024 * 1024;
}

export function resetStorageCache() { usage = null; }

const COLLECTIONS = [
  ['analyticssessions', 'Visits'],
  ['analyticspageviews', 'Page views'],
  ['analyticsevents', 'Clicks and other actions'],
  ['analyticsrecordings', 'Session recordings'],
  ['analyticsvisitors', 'Returning visitors'],
] as const;

/** Space each kind of analytics data takes in the database, for the Settings tab. */
export async function analyticsStorage() {
  const db = mongoose.connection.db!;
  const rows = await Promise.all(COLLECTIONS.map(async ([name, label]) => {
    try {
      const [stats] = await db.collection(name).aggregate([{ $collStats: { storageStats: {} } }]).toArray();
      const storage = stats?.storageStats || {};
      return { name, label, documents: Number(storage.count || 0), bytes: Number(storage.storageSize || 0) + Number(storage.totalIndexSize || 0), dataBytes: Number(storage.size || 0) };
    } catch {
      return { name, label, documents: 0, bytes: 0, dataBytes: 0 };
    }
  }));
  let database: { dataBytes: number; storageBytes: number } | null = null;
  try {
    const stats = await db.stats();
    database = { dataBytes: Number(stats.dataSize || 0), storageBytes: Number(stats.storageSize || 0) + Number(stats.indexSize || 0) };
  } catch { /* not allowed on some hosted plans */ }
  return { collections: rows, database, replayBytes: await replayBytesUsed(true) };
}
