/**
 * Device, browser and system from the user agent. In-app browsers come first,
 * because an Instagram or TikTok ad opens inside that app, and knowing so is
 * what tells an ad visit apart from someone browsing in Chrome.
 */

export type Device = 'mobile' | 'tablet' | 'desktop';
export type ParsedAgent = { device: Device; browser: string; os: string; inApp?: string; brand?: string };
export type AgentHints = { touch?: boolean; mobile?: boolean; model?: string; viewportWidth?: number };

const BOT = /bot\b|bot\/|crawl|spider|slurp|scraper|facebookexternalhit|facebookcatalog|embedly|quora link preview|outbrain|pinterest\/0\.|vkshare|w3c_validator|whatsapp\/|bitlybot|skypeuripreview|nuzzel|discordbot|qwantify|bitrix|xing-contenttabreceiver|lighthouse|pagespeed|gtmetrix|pingdom|uptime|headlesschrome|phantomjs|puppeteer|playwright|selenium|python-requests|python-urllib|aiohttp|httpx|curl\/|wget|axios|node-fetch|undici|go-http-client|okhttp|java\/|libwww|apache-httpclient|postman|insomnia|link preview|validator|feedfetcher|mediapartners|adsbot|google-read-aloud|bytespider|gptbot|claudebot|ccbot|perplexitybot/i;

export function isBot(userAgent?: string | null): boolean {
  if (!userAgent || userAgent.length < 20) return true;
  return BOT.test(userAgent);
}

// Order matters: each app also says "Safari" or "Chrome" further along.
const IN_APP: Array<[RegExp, string, string]> = [
  [/Instagram/, 'instagram', 'Instagram'],
  [/FBAN\/Messenger|FB_IAB\/MESSENGER|MessengerForiOS/i, 'messenger', 'Messenger'],
  [/FBAN|FBAV|FB_IAB|FBIOS|FB4A/, 'facebook', 'Facebook'],
  [/musical_ly|BytedanceWebview|TikTok|trill_/i, 'tiktok', 'TikTok'],
  [/Snapchat/i, 'snapchat', 'Snapchat'],
  [/Twitter for|TwitterAndroid/i, 'x', 'X'],
  [/LinkedInApp/i, 'linkedin', 'LinkedIn'],
  [/Pinterest/i, 'pinterest', 'Pinterest'],
  [/Threads\//i, 'threads', 'Threads'],
  [/Telegram/i, 'telegram', 'Telegram'],
  [/WhatsApp/i, 'whatsapp', 'WhatsApp'],
  [/MicroMessenger/i, 'wechat', 'WeChat'],
  [/ GSA\//, 'google', 'Google app'],
];

const BROWSERS: Array<[RegExp, string]> = [
  [/Opera Mini|OPiOS/, 'Opera Mini'],
  [/EdgA?\/|EdgiOS\/|Edge\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/UCBrowser|UCWEB|UBrowser/, 'UC Browser'],
  [/PHX\//, 'Phoenix'],
  [/YaBrowser/, 'Yandex'],
  [/MiuiBrowser/, 'Mi Browser'],
  [/HuaweiBrowser/, 'Huawei Browser'],
  [/VivoBrowser/, 'vivo Browser'],
  [/HeyTapBrowser/, 'HeyTap'],
  [/Brave/, 'Brave'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/; wv\)/, 'Android WebView'],
  [/CriOS\/|Chrome\//, 'Chrome'],
  [/Version\/[\d.]+.*Safari\//, 'Safari'],
];

const BRANDS: Array<[RegExp, string]> = [
  [/\bTECNO\b/i, 'Tecno'],
  [/\bInfinix\b/i, 'Infinix'],
  [/\bitel\b/i, 'itel'],
  [/\bSM-[A-Z]\d|\bSamsung\b|\bGalaxy\b/i, 'Samsung'],
  [/\b(Redmi|POCO|Xiaomi|Mi \d{1,2})\b|\b2\d{3}[0-9A-Z]{3,}\b|\bM2\d{3}/i, 'Xiaomi'],
  [/\bRMX\d{4}\b|\brealme\b/i, 'realme'],
  [/\bCPH\d{4}\b|\bOPPO\b/i, 'Oppo'],
  [/\bV2\d{3}\b|\bvivo\b/i, 'vivo'],
  [/\bPixel\b/i, 'Google'],
  [/\bNokia\b|\bTA-\d{4}\b/i, 'Nokia'],
  [/\bHUAWEI\b|\bHONOR\b|\b[A-Z]{3}-(L|AL|TL)\d{2}\b/i, 'Huawei'],
  [/\bOnePlus\b/i, 'OnePlus'],
  [/\bmoto\b|\bMotorola\b|\bXT\d{4}/i, 'Motorola'],
];

export function parseUserAgent(userAgent: string, hints: AgentHints = {}): ParsedAgent {
  const ua = userAgent || '';
  const app = IN_APP.find(([pattern]) => pattern.test(ua));

  let os = 'Other';
  if (/KAIOS/i.test(ua)) os = 'KaiOS';
  else if (/HarmonyOS|OpenHarmony/i.test(ua)) os = 'HarmonyOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Macintosh|Mac OS X/.test(ua)) os = hints.touch ? 'iOS' : 'macOS';
  else if (/Linux/.test(ua)) os = 'Linux';

  let device: Device = 'desktop';
  // An iPad asks for the desktop site and claims to be a Mac. Only touch gives it away.
  if (/iPad|Tablet|PlayBook|Silk\//i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) || (/Macintosh/.test(ua) && hints.touch)) device = 'tablet';
  else if (/Mobi|iPhone|iPod|Opera Mini|KAIOS|Windows Phone|BlackBerry|IEMobile/i.test(ua) || hints.mobile) device = 'mobile';
  // "Request desktop site" on a phone still has a phone-sized screen.
  if (device === 'desktop' && hints.touch && hints.viewportWidth && hints.viewportWidth < 600) device = 'mobile';

  const browser = app?.[2] ?? BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Other';
  const brandSource = `${hints.model || ''} ${ua}`;
  const brand = os === 'iOS' || os === 'macOS' ? 'Apple' : BRANDS.find(([pattern]) => pattern.test(brandSource))?.[1];

  return { device, browser, os, ...(app ? { inApp: app[1] } : {}), ...(brand ? { brand } : {}) };
}
