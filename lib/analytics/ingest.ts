import { createHash, randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import connectDB from '@/lib/mongodb';
import { logger } from '@/lib/logger';
import { publicSiteUrl } from '@/lib/env';
import AnalyticsEvent, { ANALYTICS_EVENT_TYPES, type AnalyticsEventType } from '@/models/AnalyticsEvent';
import AnalyticsPageview from '@/models/AnalyticsPageview';
import AnalyticsRecording from '@/models/AnalyticsRecording';
import AnalyticsSession from '@/models/AnalyticsSession';
import AnalyticsVisitor from '@/models/AnalyticsVisitor';
import { analyticsCollectSchema, analyticsEventSchema, analyticsPageSchema } from '@/lib/schemas';
import { classifyTraffic, cleanPath, cleanReferrer, hostOf, productIdFromPath, trackingQuery } from '@/lib/analytics/classify';
import { isBot, parseUserAgent } from '@/lib/analytics/userAgent';
import { edgeLocation, lookupLocation } from '@/lib/analytics/geo';
import { SESSION_TIMEOUT_MS, dailySalt, getAnalyticsSettings } from '@/lib/analytics/settings';
import { countReplayBytes, replayStorageFull } from '@/lib/analytics/storage';

export type IngestResult = { status: number; body: Record<string, unknown> };

const MAX_BATCH_BYTES = 64 * 1024;
const MAX_CHUNK_BYTES = 2 * 1024 * 1024;
const MAX_CHUNK_EXPANDED = 24 * 1024 * 1024;
const EVENT_TYPES = new Set<string>(ANALYTICS_EVENT_TYPES);
const COUNTED: Partial<Record<AnalyticsEventType, string>> = { rage_click: 'rageClicks', dead_click: 'deadClicks', error: 'jsErrors', add_to_cart: 'cartAdds' };

const ok = (body: Record<string, unknown> = {}): IngestResult => ({ status: 200, body: { ok: true, ...body } });

export function newAnalyticsId() { return randomBytes(16).toString('base64url'); }

export function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return request.headers.get('x-real-ip')?.trim() || forwarded || undefined;
}

// Only the shop's admins log in, so a session cookie means it's one of you.
export function isAdminBrowser(request: Request) {
  return /(^|;\s*)(__Secure-)?next-auth\.session-token(\.\d+)?=/.test(request.headers.get('cookie') || '');
}

const e2eMode = () => process.env.NODE_ENV !== 'production' && process.env.E2E_TEST_MODE === '1';

// Per address, in memory: a database round trip per request would cost more than the request.
const buckets = new Map<string, { count: number; resetAt: number }>();
function allowed(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size > 20_000) for (const [name, value] of buckets) if (value.resetAt <= now) buckets.delete(name);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}
export function resetIngestLimits() { buckets.clear(); }

function sameSite(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  try { return !host || new URL(origin).host === host; } catch { return false; }
}

function ownHosts(request: Request) {
  return [request.headers.get('x-forwarded-host'), request.headers.get('host'), hostOf(publicSiteUrl()), 'zibara.store']
    .filter((host): host is string => Boolean(host)).map((host) => host.split(':')[0].replace(/^www\./, '').toLowerCase());
}

/**
 * Why a request is ignored, or null to record it. Bots never show up in
 * reports, and nor do signed-in admins unless Settings says to count them.
 */
async function rejection(request: Request): Promise<string | null> {
  if (!sameSite(request)) return 'cross-site';
  if (!e2eMode() && isBot(request.headers.get('user-agent'))) return 'bot';
  if (isAdminBrowser(request)) {
    await connectDB();
    if (!(await getAnalyticsSettings()).countAdmins) return 'admin';
  }
  return null;
}

async function readBody(request: Request, max: number): Promise<Buffer | null> {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > max) return null;
  const body = Buffer.from(await request.arrayBuffer());
  return body.length > max ? null : body;
}

type Page = ReturnType<typeof analyticsPageSchema.parse>;
type Event = ReturnType<typeof analyticsEventSchema.parse>;

const strip = (value: unknown, max = 200) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : value);

// Keeps an event's details to what reports use, and the links in them to a host and path.
function eventProps(type: string, props: Record<string, unknown> = {}): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props).slice(0, 20)) {
    if (value === null || value === undefined || value === '') continue;
    if (key === 'href' && typeof value === 'string') {
      const href = value.startsWith('/') ? cleanPath(value) : cleanReferrer(value);
      if (href) out.href = href;
    } else if (key === 'src' && typeof value === 'string') {
      out.src = cleanReferrer(value) || cleanPath(value);
    } else if (key === 'q' && type === 'search') {
      out.q = strip(value, 100);
    } else {
      out[key] = strip(value, key === 'msg' ? 300 : 200);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export async function ingestBatch(request: Request): Promise<IngestResult> {
  const reason = await rejection(request);
  if (reason) return ok({ ignored: reason });
  const ip = clientIp(request);
  if (!allowed(`batch:${ip || 'unknown'}`, 240, 5 * 60_000)) return { status: 429, body: { ok: false } };
  const raw = await readBody(request, MAX_BATCH_BYTES);
  if (!raw) return { status: 413, body: { ok: false } };
  let json: unknown;
  try { json = JSON.parse(raw.toString('utf8')); } catch { return { status: 400, body: { ok: false } }; }
  const parsed = analyticsCollectSchema.safeParse(json);
  if (!parsed.success) return { status: 400, body: { ok: false } };
  const batch = parsed.data;

  await connectDB();
  const settings = await getAnalyticsSettings();
  if (!settings.enabled || settings.storageError) return ok({ stop: true });
  // Without a banner there's nobody to ask, so everyone is tracked in full.
  const mode = batch.mode === 'full' || settings.consentMode === 'off' ? 'full' : 'anonymous';
  if (mode === 'full' && (!batch.sid || !batch.vid)) return { status: 400, body: { ok: false } };

  const now = Date.now();
  // The browser's clock can be off by hours. Its times are moved by the same
  // amount its "sent at" is off, then kept within the last day.
  const skew = now - batch.at;
  const toDate = (time: number) => new Date(Math.min(now, Math.max(now - 24 * 60 * 60_000, time + skew)));
  const pages = (batch.pages as unknown[]).map((page) => analyticsPageSchema.safeParse(page)).filter((result) => result.success).map((result) => result.data as Page)
    .map((page) => ({ ...page, path: cleanPath(page.path) }));
  const events = (batch.events as unknown[]).map((event) => analyticsEventSchema.safeParse(event)).filter((result) => result.success).map((result) => result.data as Event)
    .filter((event) => EVENT_TYPES.has(event.type));
  if (!pages.length && !events.length) return ok({ sid: mode === 'anonymous' ? batch.sid ?? null : undefined });

  const userAgent = request.headers.get('user-agent') || '';
  let visitorId = batch.vid || '';
  let sessionId = batch.sid || '';
  const knownVisitor = mode === 'full' ? await AnalyticsVisitor.exists({ _id: visitorId }) : null;
  let upgraded = false;
  const ctx = batch.ctx || {};
  if (mode === 'anonymous') {
    // Phones on one mobile network often share an address, and Chrome on
    // Android reports almost the same user agent everywhere, so the screen,
    // language and time zone help tell those people apart. Hashed with
    // today's salt, it can't follow anyone past today.
    const device = [ip || '', userAgent, `${ctx.sw || 0}x${ctx.sh || 0}`, ctx.lang || '', ctx.tz || ''].join('|');
    visitorId = `a_${createHash('sha256').update(`${await dailySalt()}|${device}`).digest('base64url').slice(0, 22)}`;
    const recentSince = new Date(now - SESSION_TIMEOUT_MS);
    const claimed = sessionId && !batch.fresh ? await AnalyticsSession.exists({ _id: sessionId, visitorId, lastSeenAt: { $gte: recentSince } }) : null;
    if (!claimed) {
      const recent = batch.fresh ? null : await AnalyticsSession.findOne({ visitorId, lastSeenAt: { $gte: recentSince } }).sort({ lastSeenAt: -1 }).select('_id').lean<{ _id: string }>();
      sessionId = recent?._id || newAnalyticsId();
    }
  } else if (batch.upgrade) {
    // Accepted the banner mid-visit: the anonymous visit becomes theirs, and
    // is their first visit unless this browser has been here before.
    const owned = { visitorId, newVisitor: !knownVisitor };
    const result = await AnalyticsSession.updateOne({ _id: sessionId, consent: 'anonymous' }, { $set: { ...owned, consent: 'full' } });
    if (result.modifiedCount) {
      upgraded = true;
      await Promise.all([
        AnalyticsPageview.updateMany({ sessionId }, { $set: owned }),
        AnalyticsEvent.updateMany({ sessionId }, { $set: owned }),
      ]);
    }
  }

  const first = [...pages].sort((a, b) => a.start - b.start)[0];
  const agent = parseUserAgent(userAgent, { touch: ctx.touch, mobile: ctx.mobile, model: ctx.model, viewportWidth: ctx.vw });
  const firstPath = first?.path || cleanPath(events[0]?.path);
  const query = trackingQuery(first?.query);
  const traffic = classifyTraffic({ referrer: first?.ref, query, ownHosts: ownHosts(request), inApp: agent.inApp });
  const location = edgeLocation(request.headers) ?? lookupLocation(ip, ctx.tz);
  const startedAt = toDate(first?.start ?? events[0]?.t ?? batch.at);
  // When this batch was sent, so a heartbeat from a page open for a while still says "here now".
  const latest = toDate(batch.at);

  const sessionResult = await AnalyticsSession.findOneAndUpdate(
    { _id: sessionId },
    {
      $setOnInsert: {
        visitorId,
        consent: mode,
        startedAt,
        entryPath: firstPath,
        ...(query ? { landingQuery: query } : {}),
        ...(cleanReferrer(first?.ref) && traffic.referrerHost ? { referrer: cleanReferrer(first?.ref) } : {}),
        ...traffic,
        ...agent,
        ...(ctx.sw && ctx.sh ? { screen: `${ctx.sw}x${ctx.sh}` } : {}),
        ...(ctx.vw ? { viewportWidth: ctx.vw } : {}),
        ...(ctx.lang ? { language: ctx.lang.toLowerCase() } : {}),
        ...(ctx.tz ? { timezone: ctx.tz } : {}),
        ...(ctx.conn ? { connection: ctx.conn } : {}),
        ...(location.country ? { country: location.country } : {}),
        ...(location.region ? { region: location.region } : {}),
        ...(location.city ? { city: location.city } : {}),
        ...(mode === 'full' ? { newVisitor: !knownVisitor } : {}),
      },
      $max: { lastSeenAt: latest },
    },
    { upsert: true, returnDocument: 'after', includeResultMetadata: true, projection: { channel: 1, source: 1, medium: 1, campaign: 1, country: 1, device: 1, browser: 1, os: 1, newVisitor: 1, visitorId: 1, startedAt: 1, entryPath: 1, referrerHost: 1 } },
  ).lean<any>();
  const session = sessionResult?.value;
  if (!session || session.visitorId !== visitorId) return ok({ ignored: 'session' });
  const created = !sessionResult?.lastErrorObject?.updatedExisting;
  const dims = Object.fromEntries(['channel', 'source', 'medium', 'campaign', 'country', 'device', 'browser', 'os', 'newVisitor']
    .filter((name) => session[name] !== undefined && session[name] !== null).map((name) => [name, session[name]]));

  let activeDelta = 0;
  let clickDelta = 0;
  let newPages = 0;
  await Promise.all(pages.map(async (page) => {
    const productId = productIdFromPath(page.path);
    const vitals = Object.fromEntries(Object.entries(page.vitals || {}).map(([name, value]) => [`vitals.${name}`, value]));
    try {
      const before = await AnalyticsPageview.findOneAndUpdate(
        { _id: page.id, sessionId },
        {
          $setOnInsert: {
            sessionId, visitorId, path: page.path, startedAt: toDate(page.start),
            ...(page.title ? { title: page.title.slice(0, 300) } : {}),
            ...(productId ? { productId } : {}),
            ...(page.prev ? { prevPath: cleanPath(page.prev) } : {}),
            ...(created && page === first ? { entry: true } : {}),
            ...dims,
          },
          $max: { activeMs: page.active || 0, scrollPct: Math.round(page.scroll || 0), scrollMs: page.scrollMs || 0, clicks: page.clicks || 0, lastSeenAt: latest, ...(page.height ? { docHeight: page.height } : {}) },
          ...(page.vw || Object.keys(vitals).length ? { $set: { ...(page.vw ? { viewportWidth: page.vw } : {}), ...vitals } } : {}),
        },
        { upsert: true, returnDocument: 'before', projection: { activeMs: 1, clicks: 1 } },
      ).lean<{ activeMs?: number; clicks?: number }>();
      if (!before) newPages += 1;
      activeDelta += Math.max(0, (page.active || 0) - (before?.activeMs || 0));
      clickDelta += Math.max(0, (page.clicks || 0) - (before?.clicks || 0));
    } catch (error) {
      // The same page id in another session: someone replaying ids. Skip it.
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }));

  const inserted: Event[] = [];
  if (events.length) {
    const docs = events.map((event) => {
      const path = cleanPath(event.path || firstPath);
      const productId = typeof event.p?.productId === 'string' && /^[a-f\d]{24}$/i.test(event.p.productId) ? event.p.productId.toLowerCase() : productIdFromPath(path);
      const props = eventProps(event.type, event.p);
      return { _id: event.id, sessionId, visitorId, type: event.type, at: toDate(event.t), path, ...(event.pv ? { pageviewId: event.pv } : {}), ...(productId ? { productId } : {}), ...(props ? { props } : {}), ...dims };
    });
    try {
      await AnalyticsEvent.collection.insertMany(docs as any[], { ordered: false });
      inserted.push(...events);
    } catch (error: any) {
      // A batch sent twice: everything new went in, and the repeats are skipped.
      if (error?.code !== 11000 && !error?.writeErrors?.length) throw error;
      const failed = new Set<number>((error.writeErrors || []).map((item: any) => item.index ?? item.err?.index));
      events.forEach((event, index) => { if (!failed.has(index)) inserted.push(event); });
    }
  }

  const counters: Record<string, number> = { pageviews: newPages, activeMs: activeDelta, clicks: clickDelta, events: inserted.length };
  for (const event of inserted) {
    const field = COUNTED[event.type as AnalyticsEventType];
    if (field) counters[field] = (counters[field] || 0) + 1;
  }
  const checkout = pages.filter((page) => page.path === '/checkout').map((page) => toDate(page.start).getTime());
  const exit = [...pages].sort((a, b) => b.start - a.start)[0];
  await AnalyticsSession.updateOne({ _id: sessionId }, {
    $inc: counters,
    ...(exit ? { $set: { exitPath: exit.path } } : {}),
    ...(checkout.length ? { $min: { checkoutAt: new Date(Math.min(...checkout)) } } : {}),
  });

  if (mode === 'full' && (created || upgraded)) {
    await AnalyticsVisitor.updateOne({ _id: visitorId }, {
      $setOnInsert: {
        firstSeenAt: session.startedAt,
        firstTouch: { channel: session.channel, source: session.source, medium: session.medium, campaign: session.campaign, referrerHost: session.referrerHost, landingPath: session.entryPath, at: session.startedAt },
      },
      $max: { lastSeenAt: latest },
      $inc: { sessions: 1 },
    }, { upsert: true });
  }

  return ok(mode === 'anonymous' ? { sid: sessionId } : {});
}

export async function ingestReplay(request: Request): Promise<IngestResult> {
  const reason = await rejection(request);
  if (reason) return ok({ stop: true });
  const ip = clientIp(request);
  if (!allowed(`replay:${ip || 'unknown'}`, 180, 5 * 60_000)) return { status: 429, body: { ok: false } };
  const params = new URL(request.url).searchParams;
  const ids = ['sid', 'vid', 'rid'].map((name) => params.get(name) || '');
  const seq = Number(params.get('seq'));
  if (ids.some((id) => !/^[A-Za-z0-9_-]{8,40}$/.test(id)) || !Number.isInteger(seq) || seq < 0 || seq > 100_000) return { status: 400, body: { ok: false } };
  const [sessionId, visitorId, recordingId] = ids;

  await connectDB();
  const settings = await getAnalyticsSettings();
  if (!settings.enabled || !settings.replayEnabled || settings.storageError) return ok({ stop: true });
  if (await replayStorageFull(settings)) return ok({ stop: true, reason: 'storage' });
  // Only a visitor who agreed to be recorded can add to a recording.
  const session = await AnalyticsSession.findOne({ _id: sessionId, visitorId, consent: 'full' }).select('_id').lean();
  if (!session) return ok({ stop: true, reason: 'session' });

  const body = await readBody(request, MAX_CHUNK_BYTES);
  if (!body?.length) return { status: 413, body: { ok: false } };
  let events: Array<{ type: number; timestamp: number }>;
  try {
    const parsed = JSON.parse(gunzipSync(body, { maxOutputLength: MAX_CHUNK_EXPANDED }).toString('utf8'));
    if (!Array.isArray(parsed) || !parsed.length || !parsed.every((event) => event && typeof event.type === 'number' && typeof event.timestamp === 'number')) throw new Error('Not a list of recording events.');
    events = parsed;
  } catch {
    return { status: 400, body: { ok: false } };
  }
  const times = events.map((event) => event.timestamp);
  try {
    await AnalyticsRecording.create({
      sessionId, recordingId, seq,
      startedAt: new Date(Math.min(...times)),
      endedAt: new Date(Math.max(...times)),
      events: events.length,
      size: body.length,
      data: body,
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return ok();
    throw error;
  }
  countReplayBytes(body.length);
  await AnalyticsSession.updateOne({ _id: sessionId }, { $set: { hasReplay: true }, $inc: { replayBytes: body.length } });
  return ok();
}

export function logIngestFailure(event: string, error: unknown) {
  // A visitor closing the page mid-upload isn't a fault worth logging.
  if ((error as { code?: string })?.code === 'ECONNRESET' || (error instanceof Error && error.message === 'aborted')) return;
  // Once a minute at most, so a database outage can't flood the logs from every visitor.
  if (!allowed(`log:${event}`, 1, 60_000)) return;
  logger.error(event, { error: error instanceof Error ? error.message : String(error) });
}
