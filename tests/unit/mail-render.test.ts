import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { classifyResendFailure, resendApiBase } from '../../lib/mail/transport';
import { findPlaceholders, interpolateHtml, interpolateText, sanitizeHeaderValue, unknownPlaceholders } from '../../lib/mail/render/interpolate';
import { richTextToHtml, richTextToPlain, safeMailUrl } from '../../lib/mail/render/richText';
import { renderBlocks } from '../../lib/mail/render/blocks';
import { csvToImportRows, parseCsv, toCsv } from '../../lib/mail/csv';
import {
  MAIL_TEMPLATES,
  buildTemplateMail,
  getTemplateDefinition,
  renderCampaignSnapshot,
  sampleTemplateData,
  unsubscribeHeaders,
  validateTemplateContent,
} from '../../lib/mail/templates';
import { buildOrderReceiptHtml } from '../../lib/email';
import { mailBlockSchema, mailSettingsSchema, newsletterSubscribeSchema } from '../../lib/schemas';
import { mergeHarvestIntoContact } from '../../lib/mail/contacts';
import { isEligibleAtSend } from '../../lib/mail/audience';

// ---------- placeholders ----------

test('placeholders fill in, with fallbacks for missing values', () => {
  assert.equal(interpolateText('Hi {{firstName|there}}!', { firstName: 'Ada' }), 'Hi Ada!');
  assert.equal(interpolateText('Hi {{firstName|there}}!', {}), 'Hi there!');
  assert.equal(interpolateText('Hi {{firstName|there}}!', { firstName: '   ' }), 'Hi there!');
  assert.equal(interpolateText('Hi {{firstName}}!', {}), 'Hi !');
  assert.equal(interpolateText('{{ spaced }}', { spaced: 'ok' }), 'ok');
  assert.deepEqual(findPlaceholders('{{a}} {{b|c}} {not}'), ['a', 'b']);
  assert.deepEqual(unknownPlaceholders('{{firstName}} {{frstName}} {{frstName}}', ['firstName']), ['frstName']);
});

test('substituted values are escaped in HTML but not in plain text', () => {
  const value = { name: '<b>"Ada" & co\'s</b>' };
  assert.equal(interpolateHtml('{{name}}', value), '&lt;b&gt;&quot;Ada&quot; &amp; co&#39;s&lt;/b&gt;');
  assert.equal(interpolateText('{{name}}', value), value.name);
});

test('a value can\'t smuggle in a placeholder of its own', () => {
  assert.equal(interpolateText('{{a}}', { a: '{{b}}', b: 'secret' }), '{{b}}');
});

test('line breaks never reach a mail header', () => {
  assert.equal(sanitizeHeaderValue('Hello\r\nBcc: evil@example.com'), 'Hello Bcc: evil@example.com');
  assert.equal(sanitizeHeaderValue('  Hello\n\nthere '), 'Hello there');
});

// ---------- admin copy ----------

test('rich text supports bold, links and line breaks, and escapes everything else', () => {
  const html = richTextToHtml('**Big** <script>x</script>\n[Shop](https://zibara.store/shop?a=1&b=2)');
  assert.match(html, /<strong>Big<\/strong>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<br\/>/);
  assert.match(html, /href="https:\/\/zibara\.store\/shop\?a=1&amp;b=2"/);
  assert.equal(richTextToPlain('**Big** [Shop](https://zibara.store/)'), 'Big Shop (https://zibara.store/)');
});

test('dangerous links never make it into an email', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,<script>', 'vbscript:x', '//evil.example', 'ftp://x.example/a', 'JaVaScRiPt:alert(1)']) {
    assert.equal(safeMailUrl(url), null, url);
  }
  assert.doesNotMatch(richTextToHtml('[click](javascript:alert(1))'), /href/);
  assert.equal(safeMailUrl('https://zibara.store/a'), 'https://zibara.store/a');
  assert.equal(safeMailUrl('mailto:hi@zibara.store'), 'mailto:hi@zibara.store');
  assert.match(String(safeMailUrl('/shop')), /\/shop$/);
  assert.equal(safeMailUrl('{{unsubscribeUrl}}'), '{{unsubscribeUrl}}');
});

test('the block schema refuses dangerous links too', () => {
  assert.equal(mailBlockSchema.safeParse({ type: 'button', label: 'Go', url: 'javascript:alert(1)' }).success, false);
  assert.equal(mailBlockSchema.safeParse({ type: 'image', url: 'data:image/png;base64,xx' }).success, false);
  assert.equal(mailBlockSchema.safeParse({ type: 'button', label: 'Go', url: '/shop' }).success, true);
  assert.equal(mailBlockSchema.safeParse({ type: 'nonsense' }).success, false);
});

test('every block type renders in both HTML and plain text, escaped', () => {
  const { html, lines } = renderBlocks([
    { type: 'heading', text: 'Title <x>' },
    { type: 'text', text: 'Hello <y>' },
    { type: 'image', url: 'https://res.cloudinary.com/a.jpg', alt: 'Alt "z"', link: 'https://zibara.store/' },
    { type: 'button', label: 'Shop', url: '/shop' },
    { type: 'divider' },
    { type: 'coupon', code: 'SAVE<10>', text: 'Your code' },
    { type: 'product', name: 'Top <1>', image: 'https://res.cloudinary.com/b.jpg', url: '/product/1' },
  ]);
  assert.match(html, /Title &lt;x&gt;/);
  assert.match(html, /Hello &lt;y&gt;/);
  assert.match(html, /Alt &quot;z&quot;/);
  assert.match(html, /SAVE&lt;10&gt;/);
  assert.match(html, /Top &lt;1&gt;/);
  assert.doesNotMatch(html, /<x>|<y>|<10>|<1>/);
  const text = lines.join('\n');
  assert.match(text, /TITLE <X>/);
  assert.match(text, /Shop: .*\/shop/);
  assert.match(text, /Code: SAVE<10>/);
  assert.match(text, /Top <1>: .*\/product\/1/);
});

test('a block with an unusable link is dropped rather than rendered broken', () => {
  const { html, lines } = renderBlocks([{ type: 'button', label: 'Bad', url: 'javascript:x' }]);
  assert.equal(html, '');
  assert.deepEqual(lines, []);
});

// ---------- every template ----------

for (const definition of MAIL_TEMPLATES) {
  test(`template "${definition.key}" renders complete HTML and text from its sample data`, () => {
    const mail = buildTemplateMail(definition.key, sampleTemplateData(definition.key, '12 Yarn Street, Lagos'), definition.defaults);
    assert.ok(mail.subject.trim().length > 0);
    assert.doesNotMatch(mail.subject, /[\r\n]/);
    assert.match(mail.html, /^<!DOCTYPE html>/);
    assert.match(mail.html, /AFRO-FUTURIST LUXURY/);
    assert.match(mail.html, /#030303/);
    assert.match(mail.html, /#0a0806/);
    assert.match(mail.html, /max-width:600px/);
    assert.match(mail.text, /ZIBARASTUDIO/);
    assert.doesNotMatch(mail.html, /\{\{/, 'no leftover placeholder in HTML');
    assert.doesNotMatch(mail.text, /\{\{/, 'no leftover placeholder in text');
    assert.doesNotMatch(mail.subject, /\{\{/, 'no leftover placeholder in subject');
    assert.doesNotMatch(mail.html, /undefined|\[object Object\]|NaN/);
    assert.doesNotMatch(mail.text, /undefined|\[object Object\]|NaN/);
  });

  test(`template "${definition.key}" only uses placeholders it declares`, () => {
    assert.equal(validateTemplateContent(definition.key, definition.defaults), null);
  });
}

test('marketing templates carry an unsubscribe link and the postal address, and order ones don\'t', () => {
  for (const key of ['campaign-announcement', 'campaign-letter', 'newsletter-welcome']) {
    const mail = buildTemplateMail(key, sampleTemplateData(key, '12 Yarn Street, Lagos'), getTemplateDefinition(key)!.defaults);
    assert.match(mail.html, /Unsubscribe/, key);
    assert.match(mail.text, /Unsubscribe:/, key);
    assert.match(mail.html, /12 Yarn Street/, key);
  }
  for (const key of ['order-confirmed', 'order-shipped', 'custom-order-received', 'newsletter-confirm', 'owner-order-alert']) {
    const mail = buildTemplateMail(key, sampleTemplateData(key), getTemplateDefinition(key)!.defaults);
    assert.doesNotMatch(mail.html, /Unsubscribe/, key);
  }
});

test('unknown placeholders are refused, and a typo names the problem', () => {
  const problem = validateTemplateContent('order-shipped', { body: 'Hi {{frstName}}' });
  assert.match(String(problem), /\{\{frstName\}\}/);
  assert.match(String(problem), /\{\{firstName\}\}/);
  assert.equal(validateTemplateContent('order-shipped', { body: 'Hi {{firstName|there}}' }), null);
  assert.match(String(validateTemplateContent('not-a-template', {})), /Unknown template/);
});

test('saved wording from the old page still works, and a very long product name is fine', () => {
  const name = 'A very long product name '.repeat(20);
  const receipt = buildOrderReceiptHtml({
    orderNumber: 'CRL-3',
    customer: { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com' },
    items: [{ name, quantity: 2, price: 10 }],
    total: 20,
    currency: 'USD',
    currencyDigits: 2,
  }, { subject: 'Thanks {{firstName}} — {{orderNumber}} for {{total}}', intro: 'Hello {{firstName}}', footer: 'Bye {{firstName}}' });
  assert.equal(receipt.subject, 'Thanks Ada — CRL-3 for $20.00 USD');
  assert.match(receipt.html, /Hello Ada/);
  assert.match(receipt.html, /Bye Ada/);
  assert.match(receipt.html, /A very long product name/);
});

test('a campaign snapshot keeps recipient placeholders for later and fills in everything else', () => {
  const snapshot = renderCampaignSnapshot({
    subject: 'Hi {{firstName|there}}',
    preheader: 'Preview',
    blocks: [{ type: 'heading', text: 'Big\nNews' }, { type: 'text', text: 'Hello {{firstName|there}}' }],
    postalAddress: '12 Yarn Street',
  });
  assert.match(snapshot.html, /\{\{firstName\|there\}\}/);
  assert.match(snapshot.html, /\{\{unsubscribeUrl\}\}/);
  assert.match(snapshot.html, /Big<br\/>News/, 'the leading heading becomes the display heading');
  assert.match(snapshot.text, /BIG NEWS/);
  const first = interpolateHtml(snapshot.html, { firstName: 'Ada', unsubscribeUrl: 'https://x/u?t=1' });
  const again = interpolateHtml(snapshot.html, { firstName: 'Ada', unsubscribeUrl: 'https://x/u?t=1' });
  assert.equal(first, again, 'the body is byte-identical, which is what the idempotency key needs');
});

test('one-click unsubscribe headers follow RFC 8058', () => {
  assert.deepEqual(unsubscribeHeaders('https://zibara.store/api/newsletter/unsubscribe?token=abc'), {
    'List-Unsubscribe': '<https://zibara.store/api/newsletter/unsubscribe?token=abc>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  });
});

// ---------- classifying provider errors ----------

test('each Resend error means the right thing', () => {
  const classify = (status: number, name?: string, message?: string, headers?: HeadersInit) => classifyResendFailure(status, { name, message }, new Headers(headers));
  assert.equal(classify(429, 'rate_limit_exceeded').kind, 'rate_limited');
  assert.equal(classify(429, 'rate_limit_exceeded', 'x', { 'retry-after': '3' }).retryAfterMs, 3000);
  assert.equal(classify(429, 'daily_quota_exceeded').kind, 'daily_quota');
  assert.equal(classify(429, 'monthly_quota_exceeded').kind, 'monthly_quota');
  assert.equal(classify(409, 'invalid_idempotent_request').kind, 'idempotency_conflict');
  assert.equal(classify(409, 'concurrent_idempotent_requests').kind, 'idempotency_in_progress');
  assert.equal(classify(409, 'resource_locked').kind, 'transient');
  assert.equal(classify(500, 'application_error').kind, 'transient');
  assert.equal(classify(503, 'service_unavailable').kind, 'transient');
  assert.equal(classify(401, 'missing_api_key').kind, 'config');
  assert.equal(classify(401, 'validation_error', 'API key is invalid').kind, 'config');
  assert.equal(classify(403, 'suspended_api_key').kind, 'config');
  assert.equal(classify(403, 'validation_error', 'The domain.com domain is not verified.').kind, 'config');
  assert.equal(classify(422, 'invalid_parameter', 'Invalid `from` field.').kind, 'config');
  assert.equal(classify(400, 'validation_error', 'API key is invalid').kind, 'config');
  assert.equal(classify(422, 'invalid_parameter', 'Invalid `to` field.').badAddress, true);
  assert.equal(classify(422, 'missing_required_field', 'Missing `subject` field.').badAddress, false);
  assert.equal(classify(422, 'missing_required_field', 'Missing `subject` field.').kind, 'rejected');
});

test('the quota headers are read from any response', () => {
  const failure = classifyResendFailure(500, null, new Headers({ 'x-resend-daily-quota': '42', 'x-resend-monthly-quota': '1000' }));
  assert.deepEqual(failure.quota, { dailyUsed: 42, monthlyUsed: 1000 });
  assert.match(failure.message, /HTTP 500/);
});

test('only a loopback address can replace the real provider', () => {
  const original = process.env.RESEND_API_BASE;
  try {
    process.env.RESEND_API_BASE = 'https://evil.example';
    assert.equal(resendApiBase(), 'https://api.resend.com');
    process.env.RESEND_API_BASE = 'not a url';
    assert.equal(resendApiBase(), 'https://api.resend.com');
    process.env.RESEND_API_BASE = 'http://127.0.0.1:9999';
    assert.equal(resendApiBase(), 'http://127.0.0.1:9999');
    process.env.RESEND_API_BASE = 'http://localhost:9999/';
    assert.equal(resendApiBase(), 'http://localhost:9999');
  } finally {
    if (original === undefined) delete process.env.RESEND_API_BASE;
    else process.env.RESEND_API_BASE = original;
  }
});

// ---------- CSV ----------

test('CSV parsing handles quotes, commas, line breaks and a byte order mark', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\n"two\nlines",z\n\n'), [
    ['a', 'b'],
    ['x, y', 'he said "hi"'],
    ['two\nlines', 'z'],
  ]);
});

test('imports accept headers in any order, or a bare list of addresses', () => {
  assert.deepEqual(csvToImportRows('Last Name,EMAIL,First Name,Tags\nObi,ada@example.com,Ada,vip;friends\n'), [
    { email: 'ada@example.com', firstName: 'Ada', lastName: 'Obi', tags: ['vip', 'friends'] },
  ]);
  assert.deepEqual(csvToImportRows('a@example.com\nb@example.com\n'), [{ email: 'a@example.com' }, { email: 'b@example.com' }]);
  assert.deepEqual(csvToImportRows(''), []);
});

test('exported cells can\'t run as spreadsheet formulas', () => {
  const csv = toCsv([['=HYPERLINK("http://evil.example")', '+1', '-1', '@x', 'plain', 'a,b', 'say "hi"', null, 7]]);
  assert.equal(csv, '"\'=HYPERLINK(""http://evil.example"")",\'+1,\'-1,\'@x,plain,"a,b","say ""hi""",,7\r\n');
});

// ---------- rules ----------

test('the consent rules, spelled out', () => {
  const settings = { buyerMarketing: true };
  const strict = { buyerMarketing: false };
  const segments = (...values: string[]) => ({ segments: values as any });
  assert.equal(isEligibleAtSend({ status: 'subscribed', consent: 'opted_in' }, segments('newsletter'), strict), true);
  assert.equal(isEligibleAtSend({ status: 'subscribed', consent: 'buyer_only' }, segments('buyers'), settings), true);
  assert.equal(isEligibleAtSend({ status: 'subscribed', consent: 'buyer_only' }, segments('buyers'), strict), false);
  assert.equal(isEligibleAtSend({ status: 'subscribed', consent: 'none' }, segments('buyers'), settings), false);
  assert.equal(isEligibleAtSend({ status: 'subscribed', consent: 'none' }, segments('abandoned'), strict), true);
  for (const status of ['pending', 'unsubscribed', 'bounced', 'complained', 'invalid']) {
    assert.equal(isEligibleAtSend({ status, consent: 'opted_in' }, segments('newsletter'), settings), false, status);
  }
  assert.equal(isEligibleAtSend(null, segments('newsletter'), settings), false);
});

test('a sync never lowers consent or brings back someone who left', () => {
  const harvest = { email: 'a@example.com', paid: 1, unpaid: 0, custom: 0, spent: 5 };
  assert.equal(mergeHarvestIntoContact(null, harvest).insert?.consent, 'buyer_only');
  assert.equal(mergeHarvestIntoContact(null, { ...harvest, paid: 0, unpaid: 1 }).insert?.consent, 'none');
  assert.equal(mergeHarvestIntoContact(null, { ...harvest, lastOptInAt: new Date() }).insert?.consent, 'opted_in');
  const fromOptedIn: any = mergeHarvestIntoContact({ status: 'subscribed', consent: 'opted_in' }, harvest);
  assert.equal(fromOptedIn.update.$set.consent, undefined);
  const fromUnsubscribed: any = mergeHarvestIntoContact({ status: 'unsubscribed', consent: 'buyer_only', unsubscribedAt: new Date() }, harvest);
  assert.equal(fromUnsubscribed.update.$set.status, undefined);
  const bounced: any = mergeHarvestIntoContact({ status: 'bounced', consent: 'none' }, { ...harvest, lastOptInAt: new Date() });
  assert.equal(bounced.update.$set.status, undefined);
  assert.equal(bounced.update.$set.consent, undefined);
});

test('settings refuse values that could cause harm', () => {
  assert.equal(mailSettingsSchema.safeParse({ sendRate: 50 }).success, false, 'past the provider limit');
  assert.equal(mailSettingsSchema.safeParse({ batchSize: 0 }).success, false);
  assert.equal(mailSettingsSchema.safeParse({ marketingFrom: 'Evil\r\nBcc: x@y.com <a@b.co>' }).success, false, 'header injection');
  assert.equal(mailSettingsSchema.safeParse({ marketingFrom: 'not an address' }).success, false);
  assert.equal(mailSettingsSchema.safeParse({ marketingFrom: 'ZIBARASTUDIO <news@zibara.store>' }).success, true);
  assert.equal(mailSettingsSchema.safeParse({ marketingFrom: '' }).success, true);
  assert.equal(mailSettingsSchema.safeParse({}).success, false);
});

test('the signup form rejects bad input', () => {
  assert.equal(newsletterSubscribeSchema.safeParse({ email: 'nope' }).success, false);
  assert.equal(newsletterSubscribeSchema.safeParse({ email: 'a@b.co', source: 'hacker' }).success, false);
  assert.equal(newsletterSubscribeSchema.safeParse({ email: 'a@b.co', source: 'footer' }).success, true);
});

// ---------- route guards, checked from the source ----------

function routeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return entry === 'route.ts' ? [full] : [];
  });
}

test('every admin mail route, and every handler in it, checks for an admin first', () => {
  const files = routeFiles(join(process.cwd(), 'app/api/admin/mail'));
  assert.ok(files.length >= 15, `found ${files.length}`);
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const handlers = [...source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\([^)]*\)[^{]*\{\s*([^\n]*)/g)];
    assert.ok(handlers.length > 0, `${file} has no handlers`);
    for (const [, method, firstLine] of handlers) {
      assert.match(firstLine, /await requireAdmin\(request\)/, `${file} ${method}`);
    }
  }
});

test('campaign links to the shop are tagged for analytics, and nothing else is', async () => {
  const { withCampaignTracking } = await import('../../lib/mail/render/blocks');
  const tagged = withCampaignTracking([
    { type: 'button', label: 'Shop', url: '/shop' },
    { type: 'product', name: 'Top', url: `${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/product/abc?size=m` },
    { type: 'image', url: 'https://res.cloudinary.com/x.jpg', link: 'https://instagram.com/zibara.store' },
    { type: 'text', text: 'See the [new drop](/collections/summer) or [our Instagram](https://instagram.com/zibara.store).' },
    { type: 'button', label: 'Tagged already', url: '/shop?utm_source=whatsapp' },
  ], 'Summer Drop 2026!');
  const button = new URL((tagged[0] as { url: string }).url);
  assert.equal(button.searchParams.get('utm_source'), 'newsletter');
  assert.equal(button.searchParams.get('utm_medium'), 'email');
  assert.equal(button.searchParams.get('utm_campaign'), 'summer-drop-2026');
  assert.equal(new URL((tagged[1] as { url: string }).url).searchParams.get('size'), 'm', 'existing parameters stay');
  assert.equal((tagged[2] as { link: string }).link, 'https://instagram.com/zibara.store', 'other sites are left alone');
  assert.match((tagged[3] as { text: string }).text, /\[new drop\]\([^)]*utm_campaign=summer-drop-2026\)/);
  assert.match((tagged[3] as { text: string }).text, /\[our Instagram\]\(https:\/\/instagram\.com\/zibara\.store\)/);
  assert.equal((tagged[4] as { url: string }).url, '/shop?utm_source=whatsapp', 'a link someone tagged keeps its tags');
});
