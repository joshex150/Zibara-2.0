import { record } from 'rrweb';

/**
 * Session recording with rrweb. This whole file is loaded only once a visitor
 * has agreed to it, and imports just the recorder, not the player.
 * What anyone types is masked before it leaves the browser, as is all text
 * inside [data-analytics-mask] (order and tracking pages).
 */

const ENDPOINT = '/api/analytics/replay';
const FLUSH_MS = 5_000;
const MAX_CHUNK_BYTES = 2 * 1024 * 1024;
const MAX_RECORDING_MS = 2 * 60 * 60_000;

export type Recorder = { id: string; stop: () => void; flush: () => void; mark: (type: string, data: Record<string, unknown>) => void };

async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

export function canRecord() {
  return typeof window !== 'undefined' && 'CompressionStream' in window && typeof fetch === 'function';
}

export async function startRecorder(options: { sessionId: string; visitorId: string; recordingId: string; onStop: () => void }): Promise<Recorder | null> {
  if (!canRecord()) return null;
  const { sessionId, visitorId, recordingId } = options;
  const startedAt = Date.now();
  let buffer: unknown[] = [];
  let seq = 0;
  let stopped = false;
  let sending = Promise.resolve();

  const send = (final: boolean) => {
    if (!buffer.length) return;
    const events = buffer;
    buffer = [];
    const part = seq;
    seq += 1;
    // One piece at a time, so they arrive in order.
    sending = sending.then(async () => {
      const body = await gzip(JSON.stringify(events));
      if (body.size > MAX_CHUNK_BYTES) return;
      const query = new URLSearchParams({ sid: sessionId, vid: visitorId, rid: recordingId, seq: String(part) });
      const response = await fetch(`${ENDPOINT}?${query}`, { method: 'POST', body, keepalive: final && body.size < 60_000, headers: { 'Content-Type': 'application/octet-stream' }, credentials: 'same-origin' });
      const answer = await response.json().catch(() => null) as { stop?: boolean } | null;
      if (answer?.stop) stop();
    }).catch(() => undefined);
  };

  const stopRecording = record({
    emit(event) { if (!stopped) buffer.push(event); },
    maskAllInputs: true,
    maskTextSelector: '[data-analytics-mask]',
    blockSelector: '[data-analytics-block]',
    inlineStylesheet: true,
    recordCanvas: false,
    collectFonts: false,
    slimDOMOptions: 'all',
    // A fresh snapshot every few minutes lets playback jump anywhere without replaying from the start.
    checkoutEveryNms: 5 * 60_000,
    sampling: { mousemove: true, scroll: 150, media: 800, input: 'last' },
  });

  const timer = window.setInterval(() => {
    if (Date.now() - startedAt > MAX_RECORDING_MS) stop();
    else send(false);
  }, FLUSH_MS);

  function stop() {
    if (stopped) return;
    send(true);
    stopped = true;
    window.clearInterval(timer);
    stopRecording?.();
    options.onStop();
  }

  return {
    id: recordingId,
    stop,
    flush: () => send(true),
    mark: (type, data) => { if (!stopped) record.addCustomEvent('analytics', { type, ...data }); },
  };
}
