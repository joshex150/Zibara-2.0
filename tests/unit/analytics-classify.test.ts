import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTraffic, cleanPath, cleanReferrer, productIdFromPath, trackingQuery } from '../../lib/analytics/classify';
import { isBot, parseUserAgent } from '../../lib/analytics/userAgent';
import { MmdbDecoder, parseIp } from '../../lib/analytics/mmdb';
import { bucketFor, bucketStarts, lagosMidnight, resolveRange } from '../../lib/analytics/query';
import { countryFromTimezone } from '../../lib/analytics/geo';

const own = ['zibara.store'];
const classify = (referrer: string | null, query = '', inApp?: string) => classifyTraffic({ referrer, query, ownHosts: own, inApp });

test('ad clicks are paid traffic from the platform that ran them', () => {
  assert.deepEqual(classify(null, 'utm_source=ig&utm_medium=paid&utm_campaign=Summer%20Drop'), { channel: 'paid_social', source: 'instagram', medium: 'paid', campaign: 'summer drop' });
  assert.equal(classify('https://www.google.com/', 'gclid=abc').channel, 'paid_search');
  assert.equal(classify(null, 'ttclid=abc').source, 'tiktok');
  assert.equal(classify(null, 'ttclid=abc').channel, 'paid_social');
  assert.equal(classify(null, 'utm_source=facebook&utm_medium=cpc').channel, 'paid_social');
  assert.equal(classify(null, 'utm_source=jiji&utm_medium=cpc').channel, 'paid_other');
});

test('fbclid alone is a Facebook or Instagram post, not an ad', () => {
  const visit = classify('https://l.instagram.com/', 'fbclid=xyz');
  assert.equal(visit.source, 'instagram');
  assert.equal(visit.channel, 'organic_social');
  assert.deepEqual(visit.clickIds, ['fbclid']);
});

test('referrers sort into search, social, messaging, email and AI', () => {
  assert.equal(classify('https://www.google.com.ng/').channel, 'organic_search');
  assert.equal(classify('https://l.facebook.com/l.php?u=x').source, 'facebook');
  assert.equal(classify('https://web.whatsapp.com/').channel, 'messaging');
  assert.equal(classify('https://mail.google.com/mail/u/0').channel, 'email');
  assert.equal(classify('https://chatgpt.com/').channel, 'ai');
  assert.equal(classify('https://gemini.google.com/app').source, 'gemini');
  assert.equal(classify('https://www.nairaland.com/topic').channel, 'organic_social');
  assert.equal(classify('https://someblog.ng/post').channel, 'referral');
});

test('the shop itself and the payment pages are never a referrer', () => {
  assert.equal(classify('https://zibara.store/shop').channel, 'direct');
  assert.equal(classify('https://checkout.paystack.com/abc').channel, 'direct');
  assert.equal(classify('https://checkout.flutterwave.com/v3/hosted/pay').channel, 'direct');
});

test('tags name newsletters, WhatsApp broadcasts, influencers and QR codes', () => {
  assert.equal(classify(null, 'utm_source=newsletter&utm_medium=email&utm_campaign=july').channel, 'email');
  assert.equal(classify(null, 'utm_source=whatsapp&utm_medium=broadcast').channel, 'messaging');
  assert.equal(classify(null, 'utm_source=tolu&utm_medium=influencer').channel, 'influencer');
  assert.equal(classify(null, 'utm_source=packaging&utm_medium=qr').channel, 'offline');
});

test('an app browser with no referrer is still that app', () => {
  assert.deepEqual(classify(null, '', 'instagram'), { channel: 'organic_social', source: 'instagram', medium: 'social' });
  assert.deepEqual(classify(null), { channel: 'direct', source: '(direct)', medium: '(none)' });
});

test('paths and referrers lose anything that could identify someone', () => {
  assert.equal(cleanPath('/order-tracking?orderNumber=CRL-1&email=ada@example.com'), '/order-tracking');
  assert.equal(cleanPath('/shop/'), '/shop');
  assert.equal(cleanReferrer('https://www.google.com/search?q=ada+obi'), 'google.com/search');
  assert.equal(trackingQuery('utm_source=ig&email=ada@example.com&fbclid=1'), 'utm_source=ig&fbclid=1');
  assert.equal(productIdFromPath('/product/64B7F0C2A1B2C3D4E5F60718'), '64b7f0c2a1b2c3d4e5f60718');
  assert.equal(productIdFromPath('/product/nope'), undefined);
});

test('in-app browsers, phone makers and bots are told apart', () => {
  const instagram = parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.36.106');
  assert.deepEqual(instagram, { device: 'mobile', browser: 'Instagram', os: 'iOS', inApp: 'instagram', brand: 'Apple' });
  const tecno = parseUserAgent('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36', { model: 'TECNO KI5k' });
  assert.equal(tecno.brand, 'Tecno');
  assert.equal(tecno.browser, 'Chrome');
  assert.equal(parseUserAgent('Mozilla/5.0 (Linux; U; Android 12; en-US; Infinix X6528 Build/SP1A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0 PHX/12.5 Mobile Safari/537.36').browser, 'Phoenix');
  assert.equal(parseUserAgent('Opera/9.80 (Android; Opera Mini/7.5.33361/191.256; U; en) Presto/2.12.423 Version/12.16').browser, 'Opera Mini');
  assert.equal(parseUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', { touch: true }).device, 'tablet', 'an iPad asking for the desktop site');
  assert.equal(parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0').browser, 'Edge');
  assert.equal(isBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), true);
  assert.equal(isBot('facebookexternalhit/1.1'), true);
  assert.equal(isBot('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/130.0 Safari/537.36'), true);
  assert.equal(isBot(''), true);
  assert.equal(isBot('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'), false);
});

test('only public addresses are looked up', () => {
  assert.deepEqual([...parseIp('41.58.1.1')!], [41, 58, 1, 1]);
  assert.deepEqual([...parseIp('::ffff:41.58.1.1')!], [41, 58, 1, 1]);
  assert.equal(parseIp('2c0f:f5c0::1')!.length, 16);
  for (const address of ['10.1.2.3', '192.168.0.1', '127.0.0.1', '100.64.1.1', '::1', 'fe80::1', 'fd00::1', 'not an ip', '1.2.3.999']) {
    assert.equal(parseIp(address), null, address);
  }
});

test('the database decoder reads maps, strings, numbers and pointers', () => {
  // {"country": {"iso_code": "NG"}, "n": 300, "names": <pointer to "NG">}
  const bytes = Buffer.from([
    0xe3,
    0x47, ...Buffer.from('country'), 0xe1, 0x48, ...Buffer.from('iso_code'), 0x42, ...Buffer.from('NG'),
    0x41, ...Buffer.from('n'), 0xa2, 0x01, 0x2c,
    0x45, ...Buffer.from('names'), 0x20, 0x13,
  ]);
  const decoder = new MmdbDecoder((offset, length) => bytes.subarray(offset, offset + length), 0);
  const [value, end] = decoder.decode(0);
  assert.deepEqual(value, { country: { iso_code: 'NG' }, n: 300, names: 'NG' });
  assert.equal(end, bytes.length);
});

test('time zones place a visitor in a country when their address can\'t', () => {
  assert.equal(countryFromTimezone('Africa/Lagos'), 'NG');
  assert.equal(countryFromTimezone('Europe/London'), 'GB');
  assert.equal(countryFromTimezone('Mars/Olympus'), undefined);
});

test('report periods follow Lagos days, whatever the server clock is set to', () => {
  const now = new Date('2026-11-08T00:30:00Z'); // 01:30 on 8 November in Lagos
  const today = resolveRange('today', now);
  assert.equal(today.from.toISOString(), '2026-11-07T23:00:00.000Z');
  const week = resolveRange('7d', now);
  assert.equal(week.from.toISOString(), lagosMidnight(2026, 11, 2).toISOString());
  const lastMonth = resolveRange('last_month', now);
  assert.equal(lastMonth.from.toISOString(), '2026-09-30T23:00:00.000Z');
  assert.equal(lastMonth.to.toISOString(), '2026-10-31T23:00:00.000Z');
  const january = resolveRange('last_month', new Date('2026-01-15T12:00:00Z'));
  assert.equal(january.from.toISOString(), '2025-11-30T23:00:00.000Z');
  assert.throws(() => resolveRange('custom', now, { from: '2026-10-05', to: '2026-10-01' }));
  assert.equal(bucketFor(today.from, today.to), 'hour');
  assert.equal(bucketFor(week.from, week.to), 'day');
  assert.equal(bucketStarts(week.from, week.to, 'day').length, 7);
  assert.equal(bucketStarts(lagosMidnight(2026, 1, 1), lagosMidnight(2026, 12, 31), 'week')[0].toISOString(), lagosMidnight(2025, 12, 29).toISOString(), 'weeks start on Monday');
});
