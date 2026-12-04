/**
 * The shop's own analytics script. Pages, time actually spent on them, how far
 * people scroll, what they click, cart and checkout steps, and (with consent) a
 * recording of the visit, all sent only to this site's own server.
 *
 * Until a visitor accepts the banner nothing is stored on their device: they
 * are counted anonymously and never recorded. What anyone types is never sent.
 */
import type { Recorder } from '@/lib/analytics/client/replay';

type Mode = 'full' | 'anonymous';
type Consent = 'granted' | 'denied' | null;
type Config = { enabled: boolean; consentMode: 'ask' | 'off'; replay?: { enabled: boolean; sampleRate: number } };
type Props = Record<string, string | number | boolean | null | undefined>;
type QueuedEvent = { id: string; type: string; t: number; pv?: string; path?: string; p?: Props };
type PageState = {
  id: string; path: string; search: string; query?: string; title?: string; ref?: string; prev?: string;
  start: number; active: number; scroll: number; scrollMs: number; clicks: number; height: number; vw: number;
  vitals: Record<string, number>; clickEvents: number; errors: number; dirty: boolean;
};
type Stored = { vid?: string; sid?: string; last?: number; ck?: string; rs?: boolean };

const ENDPOINT = '/api/analytics/collect';
const CONFIG_ENDPOINT = '/api/analytics/config';
const KEYS = { store: 'crl_an', consent: 'crl_consent', off: 'crl_an_off' };
const SESSION_TIMEOUT = 30 * 60_000;
const IDLE_MS = 30_000;
// Each send is a server request. Events go within 5 seconds, so a page view
// or checkout step is on record almost at once; a visible page with nothing
// new only checks in once a minute (live views count anyone seen in the last
// five), and everything left goes when the page is hidden or left.
const EVENT_FLUSH_MS = 5_000;
const HEARTBEAT_MS = 60_000;
const MAX_CLICK_EVENTS = 150;
const MAX_QUEUE = 300;
const TRACKING_PARAM = /^(utm_[a-z]+|gclid|gbraid|wbraid|dclid|msclkid|fbclid|ttclid|twclid|li_fat_id|sccid|epik|ref|via)$/i;
const INTERACTIVE = 'a,button,input,select,textarea,label,summary,details,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"],[role="option"],[onclick],[tabindex]:not([tabindex="-1"]),[data-analytics]';
// Shown in recordings only once someone accepts, and so marked in the timeline.
const MARKED = new Set(['rage_click', 'dead_click', 'add_to_cart', 'remove_from_cart', 'begin_checkout', 'payment_started', 'newsletter_signup', 'form_submit', 'search', 'error', 'custom_order_submitted', 'contact_message_sent']);

const state = {
  started: false,
  disabled: false,
  config: null as Config | null,
  mode: 'anonymous' as Mode,
  sid: null as string | null,
  vid: null as string | null,
  upgrade: false,
  fresh: false,
  page: null as PageState | null,
  finished: [] as PageState[],
  queue: [] as QueuedEvent[],
  firstPage: true,
  lastInput: 0,
  lastTick: 0,
  lastScroll: 0,
  lastActivity: 0,
  sessionCampaign: '',
  flushTimer: 0,
  recorder: null as Recorder | null,
  recorderStarting: false,
  replaySampled: false,
  bannerOpen: false,
  listeners: new Set<() => void>(),
  vitalsPage: null as PageState | null,
  recentClicks: [] as Array<{ t: number; x: number; y: number }>,
  lastRageAt: 0,
  focusStart: new WeakMap<Element, number>(),
};

const storage = {
  get(key: string): string | null { try { return window.localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string) { try { window.localStorage.setItem(key, value); } catch { /* private mode or full */ } },
  remove(key: string) { try { window.localStorage.removeItem(key); } catch { /* unavailable */ } },
};

function newId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const readStored = (): Stored => {
  try { return JSON.parse(storage.get(KEYS.store) || '{}') || {}; } catch { return {}; }
};
const writeStored = (value: Stored) => storage.set(KEYS.store, JSON.stringify(value));

export function readConsent(): Consent {
  const value = storage.get(KEYS.consent);
  return value === 'granted' || value === 'denied' ? value : null;
}

const prefersPrivacy = () => (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

/** Tracking params only, the part of a URL that says where a visit came from. */
function trackingQuery(search: string) {
  const kept = new URLSearchParams();
  new URLSearchParams(search).forEach((value, key) => { if (TRACKING_PARAM.test(key)) kept.append(key.toLowerCase(), value); });
  return kept.toString();
}

// fbclid changes on every click, so a campaign is its tags and which ad IDs are present, not their values.
function campaignKey(query: string) {
  const params = new URLSearchParams(query);
  return ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].map((key) => params.get(key) || '').join('|')
    + `|${[...params.keys()].filter((key) => !key.startsWith('utm_')).sort().join(',')}`;
}

function skipTracking() {
  if (storage.get(KEYS.off) === '1') return true;
  // The admin heatmap shows this page in a frame, which must not count as a visit.
  if (window.self !== window.top) return true;
  if (navigator.webdriver && process.env.NEXT_PUBLIC_E2E_TEST_MODE !== '1') return true;
  return false;
}

function notify() { state.listeners.forEach((listener) => listener()); }

function chooseMode() {
  const consent = readConsent();
  const full = state.config?.consentMode === 'off' || consent === 'granted';
  state.mode = full ? 'full' : 'anonymous';
  state.bannerOpen = state.config?.consentMode === 'ask' && consent === null && !prefersPrivacy();
  if (full) ensureFullSession(Date.now());
}

function ensureFullSession(now: number) {
  const stored = readStored();
  const vid = stored.vid || newId();
  const expired = !stored.sid || !stored.last || now - stored.last > SESSION_TIMEOUT;
  if (expired || state.fresh) {
    // A visit accepted mid-way keeps the anonymous visit it started as.
    const sid = state.upgrade && state.sid ? state.sid : newId();
    const sampleRate = state.config?.replay?.sampleRate ?? 0;
    writeStored({ vid, sid, last: now, ck: state.sessionCampaign, rs: Math.random() * 100 < sampleRate });
    // A new id is all the server needs to start a new visit for this browser.
    state.fresh = false;
  } else {
    writeStored({ ...stored, vid, last: now });
  }
  const current = readStored();
  const changed = state.sid !== current.sid;
  state.vid = current.vid || vid;
  state.sid = current.sid || null;
  state.replaySampled = Boolean(current.rs);
  if (changed) restartRecorder();
}

/** Thirty minutes without a sound is a new visit, even if the tab stayed open. */
function rotateIfIdle(now: number) {
  // Another tab being used keeps the visit going, so a remembered visitor goes by the shared clock.
  const last = state.mode === 'full' ? readStored().last || 0 : state.lastActivity;
  if (!last || now - last <= SESSION_TIMEOUT) return;
  state.fresh = true;
  if (state.mode === 'anonymous') state.sid = null;
  if (state.page) {
    // The page goes on, as the first page of the new visit.
    state.page = { ...state.page, id: newId(), start: now, active: 0, scrollMs: 0, clicks: 0, clickEvents: 0, errors: 0, ref: undefined, prev: undefined, dirty: true };
  }
  state.finished = [];
}

function docHeight() {
  return Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0);
}

function measureScroll() {
  const page = state.page;
  if (!page) return;
  const height = docHeight();
  const seen = window.scrollY + window.innerHeight;
  const percent = height > 0 ? Math.min(100, Math.round((seen / height) * 100)) : 100;
  if (percent > page.scroll) { page.scroll = percent; page.dirty = true; }
  if (height > page.height) page.height = height;
}

function tick() {
  const now = Date.now();
  const page = state.page;
  if (page && document.visibilityState === 'visible' && now - state.lastInput < IDLE_MS) {
    page.active += Math.min(now - state.lastTick, 2_000);
    page.dirty = true;
  }
  state.lastTick = now;
}

function queue(type: string, props?: Props, path?: string) {
  if (state.disabled) return;
  const page = state.page;
  if (state.queue.length >= MAX_QUEUE) state.queue.shift();
  const clean: Props = {};
  for (const [key, value] of Object.entries(props || {})) if (value !== undefined && value !== '') clean[key] = typeof value === 'string' ? value.slice(0, 300) : value;
  state.queue.push({ id: newId(), type, t: Date.now(), pv: page?.id, path: path || page?.path || location.pathname, ...(Object.keys(clean).length ? { p: clean } : {}) });
  if (MARKED.has(type)) state.recorder?.mark(type, clean);
  scheduleFlush(EVENT_FLUSH_MS);
}

/**
 * Records something a shopper did, for the funnel and the session timeline.
 * Called before the script has started (a page's effects can run first), it
 * waits in the queue.
 */
export function track(type: string, props?: Props) {
  if (state.disabled || typeof window === 'undefined') return;
  queue(type, props);
  if (type === 'payment_started') send(true);
}

function snapshot(page: PageState) {
  return {
    id: page.id, path: page.path, ...(page.query ? { query: page.query } : {}), ...(page.title ? { title: page.title } : {}),
    ...(page.ref ? { ref: page.ref } : {}), ...(page.prev ? { prev: page.prev } : {}),
    start: page.start, active: Math.round(page.active), scroll: page.scroll, scrollMs: Math.round(page.scrollMs), clicks: page.clicks,
    height: page.height, vw: page.vw, ...(Object.keys(page.vitals).length ? { vitals: page.vitals } : {}),
  };
}

function context() {
  const nav = navigator as Navigator & { connection?: { effectiveType?: string }; userAgentData?: { mobile?: boolean } };
  return {
    sw: screen.width, sh: screen.height, vw: window.innerWidth,
    lang: (navigator.language || '').slice(0, 35),
    tz: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })(),
    conn: nav.connection?.effectiveType || '',
    touch: navigator.maxTouchPoints > 0,
    mobile: Boolean(nav.userAgentData?.mobile),
    model: modelHint,
  };
}

// Chrome on Android hides the phone model from the user agent, but tells a script that asks.
let modelHint = '';
function askForModel() {
  const data = (navigator as Navigator & { userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string }> } }).userAgentData;
  data?.getHighEntropyValues?.(['model']).then((values) => { modelHint = (values.model || '').slice(0, 60); }).catch(() => undefined);
}

function send(final = false) {
  if (state.disabled || !state.config) return;
  const now = Date.now();
  rotateIfIdle(now);
  if (state.mode === 'full') ensureFullSession(now);
  tick();
  const pages = [...state.finished, ...(state.page ? [state.page] : [])].filter((page) => page.dirty);
  if (!pages.length && !state.queue.length) return;
  state.lastActivity = now;
  for (const page of pages) page.title ||= document.title.slice(0, 300) || undefined;
  const events = state.queue.splice(0, MAX_QUEUE);
  const batch = {
    v: 1, at: now, sid: state.sid, vid: state.mode === 'full' ? state.vid : null, mode: state.mode,
    ...(state.upgrade ? { upgrade: true } : {}), ...(state.fresh ? { fresh: true } : {}),
    ctx: context(), pages: pages.map(snapshot), events,
  };
  for (const page of pages) page.dirty = false;
  state.finished = [];
  const body = JSON.stringify(batch);
  const settle = () => { state.upgrade = false; state.fresh = false; };
  if (final && body.length < 60_000 && typeof navigator.sendBeacon === 'function' && (state.mode === 'full' || state.sid)) {
    if (navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain;charset=UTF-8' }))) { settle(); return; }
  }
  fetch(ENDPOINT, { method: 'POST', body, keepalive: body.length < 60_000, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' })
    .then((response) => response.json())
    .then((answer: { ok?: boolean; sid?: string; stop?: boolean }) => {
      if (answer?.stop) { disable(); return; }
      if (answer?.sid && state.mode === 'anonymous') state.sid = answer.sid;
      settle();
    })
    .catch(() => {
      // Kept for the next send. The server keeps the highest totals, so nothing is counted twice.
      state.queue.unshift(...events.slice(0, MAX_QUEUE - state.queue.length));
      for (const page of pages) page.dirty = true;
    });
}

function scheduleFlush(delay: number) {
  if (state.flushTimer || state.disabled) return;
  state.flushTimer = window.setTimeout(() => { state.flushTimer = 0; send(); }, delay);
}

function disable() {
  state.disabled = true;
  state.recorder?.stop();
  state.recorder = null;
}

function finishPage() {
  if (!state.page) return;
  tick();
  measureScroll();
  state.page.dirty = true;
  state.finished.push(state.page);
  state.page = null;
}

/** Called on every route change. */
export function trackPageview(path: string, search: string) {
  if (!state.started || state.disabled || path.startsWith('/admin')) return;
  const current = state.page;
  if (current && current.path === path && current.search === search) return;
  const now = Date.now();
  rotateIfIdle(now);
  finishPage();
  const query = trackingQuery(search);
  if (query && !state.firstPage && campaignKey(query) !== state.sessionCampaign) {
    // Arriving from a different ad or link mid-visit starts a new visit, as the ad platforms count it.
    send();
    state.fresh = true;
    if (state.mode === 'anonymous') state.sid = null;
  }
  if (query) state.sessionCampaign = campaignKey(query);
  state.page = {
    id: newId(), path, search, query: query || undefined,
    ref: state.firstPage ? document.referrer || undefined : undefined,
    prev: current?.path, start: now, active: 0, scroll: 0, scrollMs: 0, clicks: 0,
    height: docHeight(), vw: window.innerWidth, vitals: {}, clickEvents: 0, errors: 0, dirty: true,
  };
  if (state.firstPage) state.vitalsPage = state.page;
  state.firstPage = false;
  state.lastInput = now;
  state.lastActivity ||= now;
  state.recorder?.mark('page', { path });
  if (path === '/shop') {
    const term = new URLSearchParams(search).get('q')?.trim();
    if (term) queue('search', { q: term });
  }
  window.requestAnimationFrame(measureScroll);
  scheduleFlush(state.config ? 1_500 : 3_000);
}

export function recordVital(name: string, value: number) {
  const key = ({ LCP: 'lcp', INP: 'inp', CLS: 'cls', FCP: 'fcp', TTFB: 'ttfb' } as Record<string, string>)[name];
  const page = state.vitalsPage;
  if (!key || !page || !Number.isFinite(value)) return;
  page.vitals[key] = key === 'cls' ? Math.round(value * 1000) / 1000 : Math.round(value);
  page.dirty = true;
}

function label(element: Element): string {
  if (element.closest('[data-analytics-mask]')) return '(hidden)';
  const named = element.getAttribute('data-analytics') || element.getAttribute('aria-label') || element.getAttribute('title');
  if (named) return named.trim().slice(0, 80);
  if (element instanceof HTMLInputElement) return ['button', 'submit', 'reset'].includes(element.type) ? element.value.slice(0, 80) : `${element.type} field`;
  if (element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) return element.name || element.tagName.toLowerCase();
  const text = (element as HTMLElement).innerText?.replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 80);
  const image = element.querySelector('img');
  return (image?.getAttribute('alt') || element.tagName.toLowerCase()).slice(0, 80);
}

/** A selector that finds the same element again, for the heatmap. */
function selector(element: Element): string {
  const parts: string[] = [];
  let node: Element | null = element;
  while (node && node !== document.body && node !== document.documentElement && parts.length < 10) {
    if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) { parts.unshift(`#${node.id}`); return parts.join('>'); }
    let part = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((child) => child.tagName === node!.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    node = parent;
  }
  return `body>${parts.join('>')}`;
}

function onClick(event: MouseEvent) {
  const now = Date.now();
  state.lastInput = now;
  const page = state.page;
  const target = event.target instanceof Element ? event.target : null;
  if (!page || !target) return;
  page.clicks += 1;
  page.dirty = true;
  const element = target.closest(INTERACTIVE) || target;
  const interactive = element !== target || target.matches(INTERACTIVE) || getComputedStyle(target).cursor === 'pointer';
  const rect = element.getBoundingClientRect();
  const link = element.closest('a');
  const href = link?.getAttribute('href') || undefined;
  const details: Props = {
    label: label(element), tag: element.tagName.toLowerCase(), sel: selector(element),
    x: Math.round(event.pageX), y: Math.round(event.pageY), vw: window.innerWidth, dh: page.height,
    rx: rect.width ? Math.round(((event.clientX - rect.left) / rect.width) * 1000) / 1000 : 0,
    ry: rect.height ? Math.round(((event.clientY - rect.top) / rect.height) * 1000) / 1000 : 0,
    ...(href ? { href: link!.href || href } : {}),
  };
  if (page.clickEvents < MAX_CLICK_EVENTS) { page.clickEvents += 1; queue('click', details); }

  // Three clicks in a second on one spot is frustration.
  state.recentClicks = [...state.recentClicks.filter((click) => now - click.t < 1_000), { t: now, x: event.clientX, y: event.clientY }];
  const near = state.recentClicks.filter((click) => Math.hypot(click.x - event.clientX, click.y - event.clientY) < 30);
  if (near.length >= 3 && now - state.lastRageAt > 1_000) { state.lastRageAt = now; queue('rage_click', { ...details, count: near.length }); }

  if (link && href) {
    try {
      const url = new URL(link.href, location.href);
      if (/^(tel|mailto|sms):$/.test(url.protocol) || (/^https?:$/.test(url.protocol) && url.host !== location.host)) {
        queue('outbound', { href: /^https?:$/.test(url.protocol) ? `${url.origin}${url.pathname}` : url.protocol.replace(':', ''), label: details.label as string });
      }
    } catch { /* not a URL */ }
  }

  // A click on something that isn't a control, and nothing happens: people expected it to do something.
  if (!interactive) {
    const before = location.href;
    let changed = false;
    const observer = new MutationObserver(() => { changed = true; });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    window.setTimeout(() => {
      observer.disconnect();
      if (!changed && location.href === before) queue('dead_click', details);
    }, 1_000);
  }
}

const isField = (element: EventTarget | null): element is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
  (element instanceof HTMLInputElement && !['hidden', 'submit', 'button', 'reset', 'image'].includes(element.type)) || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;

const formName = (form: HTMLFormElement | null) => (form?.getAttribute('data-analytics') || form?.getAttribute('name') || form?.id || location.pathname).slice(0, 80);

function onFocusIn(event: FocusEvent) {
  if (isField(event.target)) state.focusStart.set(event.target, Date.now());
}

function onFocusOut(event: FocusEvent) {
  const field = event.target;
  if (!isField(field)) return;
  const started = state.focusStart.get(field);
  const filled = field instanceof HTMLInputElement && ['checkbox', 'radio'].includes(field.type) ? field.checked : field.value.trim().length > 0;
  // Which box, and whether it was filled. Never what was in it.
  queue('form_field', { form: formName(field.form), field: (field.name || field.id || field.getAttribute('autocomplete') || field.type).slice(0, 60), filled, ms: started ? Date.now() - started : 0 });
}

function onSubmit(event: SubmitEvent) {
  if (event.target instanceof HTMLFormElement) queue('form_submit', { form: formName(event.target) });
}

function onError(message: string, source?: string, line?: number, column?: number) {
  const page = state.page;
  if (!page || page.errors >= 10 || !message || /^Script error\.?$|ResizeObserver loop/i.test(message)) return;
  page.errors += 1;
  queue('error', { msg: message.slice(0, 300), src: source || '', line: line || 0, col: column || 0 });
}

function onScroll() {
  const now = Date.now();
  state.lastInput = now;
  const page = state.page;
  if (!page) return;
  if (now - state.lastScroll < 400) { page.scrollMs += now - state.lastScroll; page.dirty = true; }
  state.lastScroll = now;
  measureScroll();
}

function attachListeners() {
  const input = () => { state.lastInput = Date.now(); };
  let lastMove = 0;
  document.addEventListener('click', onClick, { capture: true, passive: true });
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('focusout', onFocusOut, true);
  document.addEventListener('submit', onSubmit, true);
  window.addEventListener('scroll', onScroll, { passive: true });
  for (const name of ['keydown', 'pointerdown', 'touchstart', 'wheel']) window.addEventListener(name, input, { passive: true, capture: true });
  window.addEventListener('pointermove', () => { const now = Date.now(); if (now - lastMove > 1_000) { lastMove = now; input(); } }, { passive: true });
  window.addEventListener('error', (event) => onError(event.message, event.filename, event.lineno, event.colno));
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string } | string | undefined;
    onError(String((typeof reason === 'object' && reason?.message) || reason || 'Unhandled promise rejection'));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { send(true); state.recorder?.flush(); }
    else state.lastInput = Date.now();
  });
  window.addEventListener('pagehide', () => { send(true); state.recorder?.flush(); });
  state.lastTick = Date.now();
  window.setInterval(tick, 1_000);
  window.setInterval(() => {
    if (document.visibilityState !== 'visible' || !state.page) return;
    state.page.dirty = true;
    send();
  }, HEARTBEAT_MS);
}

function restartRecorder() {
  state.recorder?.stop();
  state.recorder = null;
  maybeRecord();
}

function maybeRecord() {
  if (state.disabled || state.recorder || state.recorderStarting) return;
  if (state.mode !== 'full' || !state.config?.replay?.enabled || !state.replaySampled || !state.sid || !state.vid) return;
  state.recorderStarting = true;
  const sessionId = state.sid;
  const visitorId = state.vid;
  const recordingId = newId();
  // After the page has settled, so recording never slows down what the shopper sees.
  const begin = () => import('@/lib/analytics/client/replay')
    .then(({ startRecorder }) => startRecorder({ sessionId, visitorId, recordingId, onStop: () => { if (state.recorder?.id === recordingId) state.recorder = null; } }))
    .then((recorder) => {
      state.recorderStarting = false;
      if (!recorder) return;
      // The visit changed while rrweb loaded, so this recording belongs to the new one.
      if (state.sid !== sessionId || state.mode !== 'full' || state.disabled) { recorder.stop(); maybeRecord(); return; }
      state.recorder = recorder;
      if (state.page) recorder.mark('page', { path: state.page.path });
    })
    .catch(() => { state.recorderStarting = false; });
  const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(() => { void begin(); }, { timeout: 4_000 });
  else window.setTimeout(() => { void begin(); }, 2_000);
}

/** Starts tracking once per page load. Safe to call more than once. */
export function startAnalytics() {
  if (state.started || typeof window === 'undefined') return;
  state.started = true;
  if (skipTracking()) { state.disabled = true; return; }
  attachListeners();
  askForModel();
  fetch(CONFIG_ENDPOINT, { credentials: 'same-origin' })
    .then((response) => response.json())
    .then((config: Config) => {
      if (!config?.enabled) { disable(); return; }
      state.config = config;
      chooseMode();
      notify();
      maybeRecord();
      // The page waited for this to send anything, so send soon now rather than on the slower first timer.
      window.clearTimeout(state.flushTimer);
      state.flushTimer = 0;
      if (state.page || state.queue.length) scheduleFlush(800);
    })
    .catch(() => disable());
}

// The consent banner's side of the script.
export function consentState() {
  return { open: state.bannerOpen && !state.disabled, choice: readConsent(), asking: state.config?.consentMode === 'ask' };
}

export function onConsentChange(listener: () => void) {
  state.listeners.add(listener);
  return () => { state.listeners.delete(listener); };
}

export function openConsentChoices() {
  if (state.config?.consentMode !== 'ask' || state.disabled) return;
  state.bannerOpen = true;
  notify();
}

export function setConsent(choice: 'granted' | 'denied') {
  storage.set(KEYS.consent, choice);
  state.bannerOpen = false;
  if (!state.config || state.disabled) { notify(); return; }
  if (choice === 'granted' && state.mode === 'anonymous') {
    // Everything so far in this visit becomes theirs, from now on with a recording.
    state.upgrade = Boolean(state.sid);
    state.mode = 'full';
    ensureFullSession(Date.now());
    if (state.page) state.page.dirty = true;
    maybeRecord();
    send();
  } else if (choice === 'denied' && state.mode === 'full' && state.config.consentMode === 'ask') {
    // Withdrawn: forget this browser, stop recording, carry on anonymously.
    send(true);
    storage.remove(KEYS.store);
    state.recorder?.stop();
    state.recorder = null;
    state.mode = 'anonymous';
    state.vid = null;
    state.sid = null;
    state.fresh = true;
  }
  notify();
}

/** Which visit this browser is on, so an order can be credited to what brought it. */
export function analyticsIds(): { visitorId?: string; sessionId?: string } {
  if (!state.started || state.disabled) return {};
  return { ...(state.mode === 'full' && state.vid ? { visitorId: state.vid } : {}), ...(state.sid ? { sessionId: state.sid } : {}) };
}

/** Sends what's waiting now, before the page goes to the payment gateway. */
export function flushAnalytics() {
  send(true);
  state.recorder?.flush();
}

export function isDeviceExcluded() { return storage.get(KEYS.off) === '1'; }
export function setDeviceExcluded(excluded: boolean) {
  if (excluded) storage.set(KEYS.off, '1');
  else storage.remove(KEYS.off);
}
