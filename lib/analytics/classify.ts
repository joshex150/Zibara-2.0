/**
 * Where a visit came from. UTM tags and ad click IDs on the landing page win,
 * then the referring site, the same order the ad platforms use, so a campaign
 * here carries the name it has in Meta or TikTok Ads Manager.
 */

export const CHANNELS = {
  direct: 'Direct',
  organic_search: 'Organic search',
  paid_search: 'Paid search',
  organic_social: 'Organic social',
  paid_social: 'Paid social',
  paid_other: 'Other paid',
  display: 'Display ads',
  messaging: 'Messaging apps',
  email: 'Email',
  sms: 'SMS',
  influencer: 'Influencers',
  affiliate: 'Affiliates',
  ai: 'AI assistants',
  offline: 'Offline & QR codes',
  referral: 'Other websites',
  other: 'Other campaigns',
} as const;
export type Channel = keyof typeof CHANNELS;

export type TrafficSource = {
  channel: Channel;
  source: string;
  medium: string;
  campaign?: string;
  term?: string;
  content?: string;
  referrerHost?: string;
  clickIds?: string[];
};

type SourceKind = 'search' | 'social' | 'messaging' | 'email' | 'ai';

// Lowercase, as the parameters are compared. Snapchat's ScCid becomes sccid.
export const CLICK_ID_PARAMS = ['gclid', 'gbraid', 'wbraid', 'dclid', 'msclkid', 'fbclid', 'ttclid', 'twclid', 'li_fat_id', 'sccid', 'epik'] as const;
const PAID_SEARCH_IDS = new Set(['gclid', 'gbraid', 'wbraid', 'dclid', 'msclkid']);
const PAID_SOCIAL_IDS = new Set(['ttclid', 'twclid', 'li_fat_id', 'sccid', 'epik']);
const CLICK_ID_SOURCE: Record<string, string> = {
  gclid: 'google', gbraid: 'google', wbraid: 'google', dclid: 'google', msclkid: 'bing',
  ttclid: 'tiktok', twclid: 'x', li_fat_id: 'linkedin', sccid: 'snapchat', epik: 'pinterest',
};

// Host patterns, checked in order, so gemini.google.com is an AI before google.* is search.
const KNOWN_HOSTS: Array<[RegExp, string, SourceKind]> = [
  [/^(chatgpt\.com|chat\.openai\.com)$/, 'chatgpt', 'ai'],
  [/(^|\.)perplexity\.ai$/, 'perplexity', 'ai'],
  [/^gemini\.google\.com$/, 'gemini', 'ai'],
  [/^copilot\.microsoft\.com$/, 'copilot', 'ai'],
  [/^claude\.ai$/, 'claude', 'ai'],
  [/(^|\.)deepseek\.com$/, 'deepseek', 'ai'],
  [/^(grok\.com|meta\.ai)$/, 'ai assistant', 'ai'],
  [/^mail\.google\.com$/, 'gmail', 'email'],
  [/^(outlook\.live\.com|outlook\.office(365)?\.com)$/, 'outlook', 'email'],
  [/^mail\.yahoo\.com$/, 'yahoo mail', 'email'],
  [/^mail\./, 'webmail', 'email'],
  [/(^|\.)google\.[a-z.]+$/, 'google', 'search'],
  [/(^|\.)bing\.com$/, 'bing', 'search'],
  [/(^|\.)yahoo\.[a-z.]+$/, 'yahoo', 'search'],
  [/(^|\.)duckduckgo\.com$/, 'duckduckgo', 'search'],
  [/(^|\.)yandex\.[a-z.]+$/, 'yandex', 'search'],
  [/(^|\.)baidu\.com$/, 'baidu', 'search'],
  [/(^|\.)ecosia\.org$/, 'ecosia', 'search'],
  [/^search\.brave\.com$/, 'brave', 'search'],
  [/(^|\.)(qwant\.com|startpage\.com|ask\.com|aol\.com|naver\.com)$/, 'other search', 'search'],
  [/(^|\.)instagram\.com$/, 'instagram', 'social'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'facebook', 'social'],
  [/(^|\.)(messenger\.com|m\.me)$/, 'messenger', 'messaging'],
  [/(^|\.)tiktok\.com$/, 'tiktok', 'social'],
  [/^(t\.co|(mobile\.)?twitter\.com|x\.com)$/, 'x', 'social'],
  [/(^|\.)(threads\.net|threads\.com)$/, 'threads', 'social'],
  [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, 'pinterest', 'social'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube', 'social'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin', 'social'],
  [/(^|\.)snapchat\.com$/, 'snapchat', 'social'],
  [/(^|\.)reddit\.com$/, 'reddit', 'social'],
  [/(^|\.)nairaland\.com$/, 'nairaland', 'social'],
  [/(^|\.)(quora\.com|tumblr\.com)$/, 'other social', 'social'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp', 'messaging'],
  [/^(t\.me|(web\.)?telegram\.org)$/, 'telegram', 'messaging'],
];

// Coming back from paying is the same visit, not a referral from the gateway.
const IGNORED_REFERRERS = /(^|\.)(paystack\.com|paystack\.co|flutterwave\.com|f4b-flutterwave\.com)$/;

// How people write the big sources in their own UTM tags, and the values Meta
// fills in for {{site_source_name}}.
const SOURCE_ALIASES: Record<string, string> = {
  ig: 'instagram', insta: 'instagram', fb: 'facebook', msg: 'messenger', an: 'audience network',
  tt: 'tiktok', wa: 'whatsapp', twitter: 'x', adwords: 'google', google_ads: 'google', googleads: 'google',
  youtube_ads: 'youtube', yt: 'youtube', snap: 'snapchat', tg: 'telegram',
};
const SOURCE_CONTAINS: Array<[RegExp, string]> = [
  [/instagram/, 'instagram'], [/facebook/, 'facebook'], [/tiktok/, 'tiktok'], [/whatsapp/, 'whatsapp'],
  [/snapchat/, 'snapchat'], [/pinterest/, 'pinterest'], [/telegram/, 'telegram'], [/youtube/, 'youtube'],
];
const SOURCE_KIND: Record<string, SourceKind> = {
  google: 'search', bing: 'search', yahoo: 'search', duckduckgo: 'search', yandex: 'search', baidu: 'search', ecosia: 'search', brave: 'search',
  instagram: 'social', facebook: 'social', tiktok: 'social', x: 'social', threads: 'social', pinterest: 'social', youtube: 'social',
  linkedin: 'social', snapchat: 'social', reddit: 'social', nairaland: 'social', 'audience network': 'social',
  whatsapp: 'messaging', telegram: 'messaging', messenger: 'messaging',
  gmail: 'email', outlook: 'email', newsletter: 'email',
  chatgpt: 'ai', perplexity: 'ai', gemini: 'ai', copilot: 'ai', claude: 'ai', deepseek: 'ai',
};

const PAID_MEDIUM = /^(.*cp.*|ppc|retargeting|paid.*|ads?)$/;

const clip = (value: string | null | undefined, max = 100) => {
  const trimmed = value?.trim().toLowerCase().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, max) : undefined;
};

export function normalizeSource(value?: string | null): string | undefined {
  const source = clip(value);
  if (!source) return undefined;
  if (SOURCE_ALIASES[source]) return SOURCE_ALIASES[source];
  return SOURCE_CONTAINS.find(([pattern]) => pattern.test(source))?.[1] ?? source;
}

export function hostOf(url?: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return undefined;
    return parsed.hostname.toLowerCase().replace(/^www\./, '') || undefined;
  } catch { return undefined; }
}

function knownHost(host?: string): { source: string; kind: SourceKind } | undefined {
  if (!host) return undefined;
  const match = KNOWN_HOSTS.find(([pattern]) => pattern.test(host));
  return match ? { source: match[1], kind: match[2] } : undefined;
}

function toParams(query?: URLSearchParams | string | Record<string, string> | null): URLSearchParams {
  if (!query) return new URLSearchParams();
  if (query instanceof URLSearchParams) return query;
  if (typeof query === 'string') return new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
  return new URLSearchParams(query);
}

export type ClassifyInput = {
  referrer?: string | null;
  query?: URLSearchParams | string | Record<string, string> | null;
  ownHosts?: string[];
  // An app's own browser often sends no referrer, but its user agent says which app it is.
  inApp?: string | null;
};

export function isIgnoredReferrer(host: string | undefined, ownHosts: string[] = []) {
  if (!host) return true;
  return ownHosts.some((own) => own.replace(/^www\./, '').toLowerCase() === host) || IGNORED_REFERRERS.test(host);
}

export function classifyTraffic({ referrer, query, ownHosts = [], inApp }: ClassifyInput): TrafficSource {
  const params = toParams(query);
  const lower = new Map<string, string>();
  for (const [key, value] of params) if (!lower.has(key.toLowerCase())) lower.set(key.toLowerCase(), value);
  const utm = {
    source: normalizeSource(lower.get('utm_source')),
    medium: clip(lower.get('utm_medium'))?.replace(/[\s-]+/g, '_'),
    campaign: clip(lower.get('utm_campaign'), 150),
    term: clip(lower.get('utm_term')),
    content: clip(lower.get('utm_content'), 150),
  };
  const clickIds = CLICK_ID_PARAMS.filter((name) => lower.get(name)?.trim());
  const rawHost = hostOf(referrer);
  const referrerHost = isIgnoredReferrer(rawHost, ownHosts) ? undefined : rawHost;
  const known = knownHost(referrerHost);
  const inAppSource = inApp && SOURCE_KIND[inApp] === 'social' ? inApp : undefined;

  let source = utm.source;
  if (!source) {
    const paidId = clickIds.find((id) => CLICK_ID_SOURCE[id]);
    if (paidId) source = CLICK_ID_SOURCE[paidId];
    else if (clickIds.includes('fbclid')) source = known && ['instagram', 'facebook', 'threads', 'messenger'].includes(known.source) ? known.source : inAppSource || 'facebook';
  }
  source ||= normalizeSource(lower.get('ref') || lower.get('via')) || known?.source || referrerHost || inAppSource || '(direct)';
  const kind = SOURCE_KIND[source] ?? known?.kind;

  const medium = utm.medium
    || (clickIds.some((id) => PAID_SEARCH_IDS.has(id)) ? 'cpc' : undefined)
    || (clickIds.some((id) => PAID_SOCIAL_IDS.has(id)) ? 'paid_social' : undefined)
    || (kind === 'search' ? 'organic' : kind === 'social' ? 'social' : kind === 'messaging' ? 'messaging' : kind === 'email' ? 'email' : kind === 'ai' ? 'ai' : undefined)
    || (source !== '(direct)' ? 'referral' : '(none)');

  const tagged = Boolean(utm.source || utm.medium || utm.campaign);
  const paid = PAID_MEDIUM.test(medium);
  let channel: Channel;
  if (/^(e[-_ ]?mail|newsletter)$/.test(medium) || /^(e[-_ ]?mail|newsletter)$/.test(source) || kind === 'email') channel = 'email';
  else if (medium === 'sms' || source === 'sms') channel = 'sms';
  else if (kind === 'ai') channel = 'ai';
  else if ((kind === 'search' && paid) || clickIds.some((id) => PAID_SEARCH_IDS.has(id))) channel = 'paid_search';
  else if (((kind === 'social' || kind === 'messaging') && paid) || clickIds.some((id) => PAID_SOCIAL_IDS.has(id)) || /^paid_?social$/.test(medium)) channel = 'paid_social';
  else if (/^(display|banner|expandable|interstitial|cpm)$/.test(medium)) channel = 'display';
  else if (/^(influencers?|creators?|ambassadors?|kol)$/.test(medium)) channel = 'influencer';
  else if (/^(affiliates?|partners?)$/.test(medium)) channel = 'affiliate';
  else if (/^(qr|qr_?code|print|flyers?|offline|posters?|packaging|business_?card|event)$/.test(medium) || /^(qr|qr_?code)$/.test(source)) channel = 'offline';
  else if (kind === 'messaging' || /^(whatsapp|messaging|broadcast|chat)$/.test(medium)) channel = 'messaging';
  else if (paid) channel = 'paid_other';
  else if (kind === 'social' || /^(social|social_?network|social_?media|sm|organic_?social)$/.test(medium)) channel = 'organic_social';
  else if (kind === 'search' || medium === 'organic') channel = 'organic_search';
  else if (medium === 'referral' && !tagged) channel = 'referral';
  else if (source === '(direct)' && !tagged) channel = 'direct';
  else channel = 'other';

  return {
    channel,
    source,
    medium,
    ...(utm.campaign ? { campaign: utm.campaign } : {}),
    ...(utm.term ? { term: utm.term } : {}),
    ...(utm.content ? { content: utm.content } : {}),
    ...(referrerHost ? { referrerHost } : {}),
    ...(clickIds.length ? { clickIds } : {}),
  };
}

/** A path as it's grouped in reports: no query, no trailing slash, bounded length. */
export function cleanPath(path?: string | null): string {
  let value = String(path || '/').split(/[?#]/)[0] || '/';
  if (!value.startsWith('/')) value = `/${value}`;
  value = value.replace(/\/{2,}/g, '/');
  if (value.length > 1) value = value.replace(/\/+$/, '');
  try { value = decodeURI(value); } catch { /* keep it encoded */ }
  return value.slice(0, 300) || '/';
}

/** Host and path of the referring page. Its query string can hold someone's search or email. */
export function cleanReferrer(referrer?: string | null): string | undefined {
  if (!referrer) return undefined;
  try {
    const parsed = new URL(referrer);
    if (!/^https?:$/.test(parsed.protocol)) return undefined;
    return `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname === '/' ? '' : parsed.pathname}`.slice(0, 300);
  } catch { return undefined; }
}

export function productIdFromPath(path: string): string | undefined {
  return /^\/product\/([a-f\d]{24})$/i.exec(path)?.[1]?.toLowerCase();
}

/** Only the tags that say where a visit came from, never anything else on the URL. */
export function trackingQuery(search?: string | null): string {
  const params = toParams(search);
  const kept = new URLSearchParams();
  for (const [key, value] of params) {
    const name = key.toLowerCase();
    if ((name.startsWith('utm_') || (CLICK_ID_PARAMS as readonly string[]).includes(name) || name === 'ref' || name === 'via') && value.length <= 500) kept.append(name, value);
  }
  return kept.toString();
}
