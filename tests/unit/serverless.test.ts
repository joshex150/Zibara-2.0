import test from 'node:test';
import assert from 'node:assert/strict';
import { isServerless } from '../../lib/env';
import { cronAuthorized } from '../../lib/cron';
import { edgeLocation } from '../../lib/analytics/geo';

function withEnv(values: Record<string, string | undefined>, run: () => void) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const vercelHeaders = new Headers({
  'x-vercel-ip-country': 'ng',
  'x-vercel-ip-country-region': 'LA',
  'x-vercel-ip-city': 'Victoria%20Island',
});

test('Vercel counts as serverless, and SERVERLESS overrides either way', () => {
  withEnv({ VERCEL: '1', SERVERLESS: undefined }, () => assert.equal(isServerless(), true));
  withEnv({ VERCEL: undefined, SERVERLESS: undefined }, () => assert.equal(isServerless(), false));
  withEnv({ VERCEL: '1', SERVERLESS: '0' }, () => assert.equal(isServerless(), false));
  withEnv({ VERCEL: undefined, SERVERLESS: '1' }, () => assert.equal(isServerless(), true));
});

test('on Vercel the visitor location comes from the edge headers, decoded', () => {
  withEnv({ VERCEL: '1', SERVERLESS: undefined }, () => {
    assert.deepEqual(edgeLocation(vercelHeaders), { country: 'NG', region: 'LA', city: 'Victoria Island', source: 'ip' });
    assert.equal(edgeLocation(new Headers()), null);
    assert.equal(edgeLocation(new Headers({ 'x-vercel-ip-country': 'XX' })), null);
    assert.deepEqual(edgeLocation(new Headers({ 'x-vercel-ip-country': 'GB', 'x-vercel-ip-city': '%E0%A4%A' })), { country: 'GB', region: undefined, city: '%E0%A4%A', source: 'ip' });
  });
});

test('off Vercel the same headers are not trusted, since a visitor could send them', () => {
  withEnv({ VERCEL: undefined, SERVERLESS: undefined }, () => assert.equal(edgeLocation(vercelHeaders), null));
});

test('cron routes need the exact secret, and nothing passes when none is set', () => {
  const call = (headers: Record<string, string>) => new Request('https://zibara.store/api/cron/maintenance', { headers });
  withEnv({ CRON_SECRET: 's3cret-value' }, () => {
    assert.equal(cronAuthorized(call({ authorization: 'Bearer s3cret-value' })), true);
    assert.equal(cronAuthorized(call({ 'x-cron-secret': 's3cret-value' })), true);
    assert.equal(cronAuthorized(call({ authorization: 'Bearer wrong' })), false);
    assert.equal(cronAuthorized(call({})), false);
  });
  withEnv({ CRON_SECRET: undefined }, () => {
    assert.equal(cronAuthorized(call({ authorization: 'Bearer ' })), false);
    assert.equal(cronAuthorized(call({})), false);
  });
});
