'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import 'rrweb/dist/style.css';
import { analyticsApi, formatDuration } from '@/components/admin/analytics/ui';

/**
 * Plays back a visit recorded with rrweb. The page is rebuilt in a sandboxed
 * frame with no scripts, so nothing in a recording can run here. A visit can
 * span several tabs, each its own recording.
 */

type RecordingInfo = { id: string; startedAt: string; endedAt: string; pieces: number; bytes: number };
type RrwebEvent = { type: number; timestamp: number; data?: any };
type Marker = { at: number; kind: 'page' | 'commerce' | 'problem'; label: string };
type ReplayerLike = {
  play: (offset?: number) => void; pause: (offset?: number) => void; getCurrentTime: () => number;
  getMetaData: () => { startTime: number; endTime: number; totalTime: number };
  setConfig: (config: Record<string, unknown>) => void; on: (event: string, handler: (payload?: any) => void) => void; destroy: () => void;
  wrapper: HTMLElement;
};

export type ReplayHandle = { seekTo: (serverTime: number) => void };

const MARKER_COLORS = { page: '#2a78d6', commerce: '#1baf7a', problem: '#d03b3b' };
const MARKER_LABELS = { page: 'Page', commerce: 'Cart and checkout', problem: 'Frustration or error' };
const COMMERCE = new Set(['add_to_cart', 'remove_from_cart', 'begin_checkout', 'payment_started', 'newsletter_signup', 'custom_order_submitted', 'contact_message_sent', 'form_submit', 'search']);
const PROBLEMS = new Set(['rage_click', 'dead_click', 'error']);
const NAMES: Record<string, string> = {
  add_to_cart: 'Added to cart', remove_from_cart: 'Removed from cart', begin_checkout: 'Opened checkout', payment_started: 'Went to pay',
  newsletter_signup: 'Joined the newsletter', custom_order_submitted: 'Sent a custom order', contact_message_sent: 'Sent a message',
  form_submit: 'Sent a form', search: 'Searched', rage_click: 'Rage click', dead_click: 'Dead click', error: 'Error',
};
const SPEEDS = [1, 2, 4, 8];

function markersOf(events: RrwebEvent[]): Marker[] {
  const markers: Marker[] = [];
  for (const event of events) {
    if (event.type === 4 && event.data?.href) {
      try { markers.push({ at: event.timestamp, kind: 'page', label: new URL(event.data.href).pathname }); } catch { /* not a URL */ }
    } else if (event.type === 5 && event.data?.tag === 'analytics') {
      const payload = event.data.payload || {};
      if (payload.type === 'page') markers.push({ at: event.timestamp, kind: 'page', label: String(payload.path || '') });
      else if (COMMERCE.has(payload.type)) markers.push({ at: event.timestamp, kind: 'commerce', label: `${NAMES[payload.type] || payload.type}${payload.name ? `: ${payload.name}` : payload.q ? `: ${payload.q}` : ''}` });
      else if (PROBLEMS.has(payload.type)) markers.push({ at: event.timestamp, kind: 'problem', label: `${NAMES[payload.type]}${payload.label ? ` on ${payload.label}` : payload.msg ? `: ${payload.msg}` : ''}` });
    }
  }
  // A page load records both its address and our page mark; one is enough.
  return markers.filter((marker, index) => !(marker.kind === 'page' && markers.slice(0, index).some((other) => other.kind === 'page' && other.label === marker.label && Math.abs(other.at - marker.at) < 1500)));
}

export const ReplayPlayer = forwardRef<ReplayHandle, { sessionId: string; recordings: RecordingInfo[]; pageviews: Array<{ path: string; startedAt: string }> }>(
  function ReplayPlayer({ sessionId, recordings, pageviews }, ref) {
    const stage = useRef<HTMLDivElement>(null);
    const mount = useRef<HTMLDivElement>(null);
    const replayer = useRef<ReplayerLike | null>(null);
    const [index, setIndex] = useState(0);
    const [events, setEvents] = useState<RrwebEvent[] | null>(null);
    const [error, setError] = useState('');
    const [playing, setPlaying] = useState(false);
    const [time, setTime] = useState(0);
    const [total, setTotal] = useState(0);
    const [speed, setSpeed] = useState(1);
    const [skipIdle, setSkipIdle] = useState(true);
    const [size, setSize] = useState({ width: 390, height: 844 });
    const [scale, setScale] = useState(1);
    const pendingSeek = useRef<number | null>(null);
    const recording = recordings[index];

    useEffect(() => {
      let active = true;
      setEvents(null);
      setError('');
      analyticsApi<RrwebEvent[]>(`/api/admin/analytics/sessions/${encodeURIComponent(sessionId)}/recordings/${encodeURIComponent(recording.id)}`)
        .then(({ data }) => { if (active) setEvents([...data].sort((a, b) => a.timestamp - b.timestamp)); })
        .catch((caught: Error) => { if (active) setError(caught.message); });
      return () => { active = false; };
    }, [sessionId, recording.id]);

    const markers = useMemo(() => (events ? markersOf(events) : []), [events]);
    const start = events?.[0]?.timestamp || 0;

    // Recordings carry the browser's clock and visits the server's. Matching
    // pages between the two finds the difference, so a timeline click lands right.
    const skew = useMemo(() => {
      const differences: number[] = [];
      for (const marker of markers.filter((item) => item.kind === 'page')) {
        const view = pageviews.find((item) => item.path === marker.label && Math.abs(new Date(item.startedAt).getTime() - marker.at) < 24 * 60 * 60_000);
        if (view) differences.push(new Date(view.startedAt).getTime() - marker.at);
      }
      differences.sort((a, b) => a - b);
      return differences.length ? differences[Math.floor(differences.length / 2)] : 0;
    }, [markers, pageviews]);

    useEffect(() => {
      if (!events || events.length < 2 || !mount.current) return;
      let disposed = false;
      let frame = 0;
      import('@/lib/analytics/client/rrwebPlayer').then(({ Replayer }) => {
        if (disposed || !mount.current) return;
        mount.current.innerHTML = '';
        const player = new Replayer(events as any, {
          root: mount.current,
          skipInactive: skipIdle,
          speed,
          showWarning: false,
          triggerFocus: false,
          mouseTail: { strokeStyle: 'rgba(239, 239, 201, 0.6)', lineWidth: 3, duration: 600 },
          UNSAFE_replayCanvas: false,
        }) as unknown as ReplayerLike;
        replayer.current = player;
        const meta = player.getMetaData();
        setTotal(meta.totalTime);
        setTime(0);
        const viewport = events.find((event) => event.type === 4 && event.data?.width);
        if (viewport) setSize({ width: viewport.data.width, height: viewport.data.height });
        player.on('resize', (dimension: { width: number; height: number }) => setSize({ width: dimension.width, height: dimension.height }));
        player.on('finish', () => {
          setPlaying(false);
          setTime(meta.totalTime);
          if (index < recordings.length - 1) window.setTimeout(() => setIndex((value) => value + 1), 800);
        });
        const tick = () => {
          setTime(Math.min(player.getCurrentTime(), meta.totalTime));
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        if (pendingSeek.current !== null) {
          player.play(pendingSeek.current);
          setPlaying(true);
          pendingSeek.current = null;
        } else {
          player.pause(0);
          setPlaying(false);
        }
      }).catch((caught: Error) => setError(`The player couldn't start: ${caught.message}`));
      return () => {
        disposed = true;
        cancelAnimationFrame(frame);
        replayer.current?.destroy();
        replayer.current = null;
      };
      // The player is rebuilt only for new events; speed and skipping change in place below.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [events]);

    useEffect(() => { replayer.current?.setConfig({ speed, skipInactive: skipIdle }); }, [speed, skipIdle]);

    useEffect(() => {
      const element = stage.current;
      if (!element) return;
      const fit = () => {
        const maxHeight = Math.max(320, Math.min(window.innerHeight * 0.7, 720));
        setScale(Math.min(element.clientWidth / size.width, maxHeight / size.height, 1.5));
      };
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(element);
      return () => observer.disconnect();
    }, [size]);

    useEffect(() => {
      const wrapper = replayer.current?.wrapper;
      if (!wrapper) return;
      wrapper.style.transform = `scale(${scale})`;
      wrapper.style.transformOrigin = 'top left';
    }, [scale, events, size]);

    const seek = useCallback((offset: number) => {
      const player = replayer.current;
      if (!player) return;
      const clamped = Math.max(0, Math.min(offset, total));
      if (playing) player.play(clamped); else player.pause(clamped);
      setTime(clamped);
    }, [playing, total]);

    useImperativeHandle(ref, () => ({
      seekTo: (serverTime: number) => {
        const clientTime = serverTime - skew;
        const target = recordings.findIndex((item) => clientTime <= new Date(item.endedAt).getTime() + 1000);
        const chosen = target === -1 ? recordings.length - 1 : target;
        if (chosen !== index) {
          pendingSeek.current = Math.max(0, clientTime - new Date(recordings[chosen].startedAt).getTime());
          setIndex(chosen);
        } else if (replayer.current) {
          const offset = Math.max(0, clientTime - start);
          replayer.current.play(offset);
          setPlaying(true);
          setTime(offset);
        }
        stage.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      },
    }), [index, recordings, skew, start]);

    const toggle = () => {
      const player = replayer.current;
      if (!player) return;
      if (playing) { player.pause(); setPlaying(false); }
      else { player.play(time >= total ? 0 : time); setPlaying(true); }
    };

    return (
      <div>
        {recordings.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Recordings in this visit">
            {recordings.map((item, position) => (
              <button key={item.id} type="button" aria-pressed={position === index} onClick={() => setIndex(position)}
                className={`h-9  border border-solid px-3 text-xs font-semibold ${position === index ? 'border-zibara-cream/50 bg-zibara-crimson text-zibara-cream' : 'border-zibara-cream/20'}`}>
                Tab {position + 1} · {formatDuration(new Date(item.endedAt).getTime() - new Date(item.startedAt).getTime())}
              </button>
            ))}
          </div>
        )}
        <div ref={stage} className="relative w-full overflow-hidden bg-[#2b0f1b]" style={{ height: Math.round(size.height * scale) }} data-testid="replay-stage">
          <div className="absolute left-1/2 top-0" style={{ width: Math.round(size.width * scale), transform: 'translateX(-50%)' }}>
            <div ref={mount} />
          </div>
          {!events && !error && <p className="absolute inset-x-0 top-1/3 text-center text-sm text-zibara-cream">Loading the recording…</p>}
          {error && <p className="absolute inset-x-4 top-1/3 text-center text-sm text-zibara-cream">{error}</p>}
          {events && events.length < 2 && <p className="absolute inset-x-4 top-1/3 text-center text-sm text-zibara-cream">This recording is too short to play.</p>}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zibara-crimson text-zibara-cream" disabled={!events || events.length < 2}>
            {playing ? <Pause size={18} /> : time >= total && total > 0 ? <RotateCcw size={18} /> : <Play size={18} className="translate-x-px" />}
          </button>
          <span className="shrink-0 text-xs tabular-nums">{formatClock(time)} / {formatClock(total)}</span>
          <div className="relative order-last h-8 w-full sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">
            <input type="range" min={0} max={Math.max(total, 1)} value={Math.min(time, total)} step={100} onChange={(event) => seek(Number(event.target.value))} aria-label="Position in the recording" className="absolute inset-0 h-8 w-full cursor-pointer accent-zibara-cream" />
            <div className="pointer-events-none absolute inset-x-0 top-0 h-2" aria-hidden="true">
              {markers.map((marker, position) => (
                <span key={`${marker.at}-${position}`} className="absolute top-0 h-2 w-1 rounded-full" title={marker.label} style={{ left: `${total ? ((marker.at - start) / total) * 100 : 0}%`, background: MARKER_COLORS[marker.kind] }} />
              ))}
            </div>
          </div>
          <label className="flex shrink-0 items-center gap-1 text-xs">
            <span className="sr-only">Speed</span>
            <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} className="h-9 w-auto py-0 text-xs" aria-label="Playback speed">
              {SPEEDS.map((value) => <option key={value} value={value}>{value}×</option>)}
            </select>
          </label>
          <label className="flex shrink-0 items-center gap-2 text-xs"><input type="checkbox" checked={skipIdle} onChange={(event) => setSkipIdle(event.target.checked)} />Skip quiet parts</label>
        </div>

        {markers.length > 0 && (
          <>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {(Object.keys(MARKER_COLORS) as Array<keyof typeof MARKER_COLORS>).map((kind) => (
                <span key={kind} className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: MARKER_COLORS[kind] }} />{MARKER_LABELS[kind]}</span>
              ))}
            </div>
            <ol className="mt-3 max-h-56 divide-y divide-zibara-cream/5 overflow-y-auto border border-zibara-cream/10 bg-zibara-cream/5" aria-label="Moments in this recording">
              {markers.map((marker, position) => (
                <li key={`${marker.at}-${position}`}>
                  <button type="button" onClick={() => { seek(marker.at - start); replayer.current?.play(Math.max(0, marker.at - start)); setPlaying(true); }} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-zibara-cream/5">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: MARKER_COLORS[marker.kind] }} aria-hidden="true" />
                    <span className="w-12 shrink-0 text-xs tabular-nums">{formatClock(marker.at - start)}</span>
                    <span className="min-w-0 truncate">{marker.label}</span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    );
  },
);

function formatClock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}
