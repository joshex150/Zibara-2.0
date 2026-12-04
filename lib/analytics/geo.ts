import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { logger } from '@/lib/logger';
import { isServerless } from '@/lib/env';
import { MmdbReader } from '@/lib/analytics/mmdb';
import { TIMEZONE_COUNTRY } from '@/lib/analytics/timezones';

/**
 * Where a visitor is, from DB-IP's free city database (CC BY 4.0, refreshed
 * monthly), kept on this server so no visitor's address is sent anywhere.
 * Until it has downloaded, and for addresses it doesn't know, the browser's
 * time zone still gives the country.
 */

export type Location = { country?: string; region?: string; city?: string; source?: 'ip' | 'timezone' };

const FILE = 'dbip-city-lite.mmdb';
const MAX_AGE_MS = 35 * 24 * 60 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

const state: { reader: MmdbReader | null; builtAt?: Date; error?: string; downloading?: Promise<void>; cache: Map<string, Location> } = {
  reader: null,
  cache: new Map(),
};

export const geoDirectory = () => process.env.ANALYTICS_GEO_DIR || join(tmpdir(), 'zibara-geo');
const geoFile = () => join(geoDirectory(), FILE);

function downloadsEnabled() {
  const setting = process.env.ANALYTICS_GEO_DOWNLOAD;
  if (setting === '0') return false;
  if (setting === '1') return true;
  // On serverless hosts every new instance starts with an empty disk, so it
  // would download and unpack the whole database again: the host's own
  // location headers are used there instead (edgeLocation).
  return process.env.NODE_ENV === 'production' && !isServerless();
}

const decodeHeader = (value: string | null) => {
  if (!value?.trim()) return undefined;
  try {
    return decodeURIComponent(value).trim().slice(0, 100) || undefined;
  } catch {
    return value.trim().slice(0, 100) || undefined;
  }
};

/**
 * The visitor's location as Vercel's edge saw it. Only on serverless hosts,
 * where the edge sets these headers itself; anywhere else a visitor could
 * send them, so they are not trusted.
 */
export function edgeLocation(headers: Headers): Location | null {
  if (!isServerless()) return null;
  const country = headers.get('x-vercel-ip-country')?.trim().toUpperCase();
  if (!country || !/^[A-Z]{2}$/.test(country) || country === 'XX') return null;
  return {
    country,
    region: decodeHeader(headers.get('x-vercel-ip-country-region')),
    city: decodeHeader(headers.get('x-vercel-ip-city')),
    source: 'ip',
  };
}

function openDatabase(path: string) {
  const reader = MmdbReader.open(path);
  if (!/city/i.test(String(reader.metadata.database_type || ''))) {
    reader.close();
    throw new Error(`Expected a city database, got "${reader.metadata.database_type}".`);
  }
  state.reader?.close();
  state.reader = reader;
  state.builtAt = reader.metadata.build_epoch ? new Date(Number(reader.metadata.build_epoch) * 1000) : statSync(path).mtime;
  state.cache.clear();
  state.error = undefined;
}

const monthStamp = (date: Date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

async function download(path: string) {
  mkdirSync(geoDirectory(), { recursive: true });
  const now = new Date();
  const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  let lastError = '';
  // A new month's file appears on its first day, so fall back to last month's.
  for (const stamp of [monthStamp(now), monthStamp(previous)]) {
    const url = `https://download.db-ip.com/free/dbip-city-lite-${stamp}.mmdb.gz`;
    const partial = `${path}.${process.pid}.partial`;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!response.ok || !response.body) { lastError = `HTTP ${response.status} for ${stamp}`; continue; }
      await pipeline(Readable.fromWeb(response.body as any), createGunzip(), createWriteStream(partial));
      // Opening it proves the file is whole before it replaces a working one.
      MmdbReader.open(partial).close();
      renameSync(partial, path);
      logger.info('analytics.geo_downloaded', { month: stamp });
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      rmSync(partial, { force: true });
    }
  }
  throw new Error(`Could not download the location database: ${lastError}`);
}

/** Opens the database, downloading or refreshing it first when allowed. Never throws. */
export async function ensureGeoDatabase(): Promise<void> {
  if (state.downloading) return state.downloading;
  state.downloading = (async () => {
    const path = geoFile();
    try {
      const stale = !existsSync(path) || Date.now() - statSync(path).mtimeMs > MAX_AGE_MS;
      if (stale && downloadsEnabled()) await download(path);
      if (existsSync(path) && (!state.reader || stale)) openDatabase(path);
      else if (!existsSync(path)) state.error = downloadsEnabled() ? 'Not downloaded yet.' : 'Downloads are off on this server, so only time zones are used.';
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
      logger.warn('analytics.geo_unavailable', { error: state.error });
    } finally {
      state.downloading = undefined;
    }
  })();
  return state.downloading;
}

export function geoStatus() {
  if (!state.reader && isServerless() && process.env.ANALYTICS_GEO_DOWNLOAD !== '1') {
    return { ready: true, builtAt: null, error: null, source: 'edge' as const };
  }
  return { ready: Boolean(state.reader), builtAt: state.builtAt ?? null, error: state.reader ? null : state.error ?? null };
}

// DB-IP names districts as "Lagos (Victoria Island Annex)". Reports group by the city.
const englishName = (value: any): string | undefined => {
  const name = value?.names?.en ?? (value?.names ? Object.values(value.names)[0] : undefined);
  const plain = typeof name === 'string' ? name.replace(/\s*\([^)]*\)\s*$/, '').trim() : '';
  return plain ? plain.slice(0, 100) : undefined;
};

export function countryFromTimezone(timezone?: string | null): string | undefined {
  return timezone ? TIMEZONE_COUNTRY[timezone] : undefined;
}

export function lookupLocation(ip?: string | null, timezone?: string | null): Location {
  if (ip && state.reader) {
    const cached = state.cache.get(ip);
    if (cached) return cached;
    let found: Location | null = null;
    try {
      const record = state.reader.lookup(ip);
      const country = record?.country?.iso_code;
      if (typeof country === 'string' && /^[A-Z]{2}$/.test(country)) {
        found = { country, region: englishName(record?.subdivisions?.[0]), city: englishName(record?.city), source: 'ip' };
      }
    } catch (error) {
      logger.warn('analytics.geo_lookup_failed', { error: error instanceof Error ? error.message : String(error) });
    }
    if (found) {
      state.cache.set(ip, found);
      if (state.cache.size > 5000) state.cache.delete(state.cache.keys().next().value!);
      return found;
    }
  }
  const country = countryFromTimezone(timezone);
  return country ? { country, source: 'timezone' } : {};
}

/** For tests: point lookups at a database file, or at nothing. */
export function useGeoDatabase(path: string | null) {
  state.reader?.close();
  state.reader = null;
  state.cache.clear();
  if (path) openDatabase(path);
}
