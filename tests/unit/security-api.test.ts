import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { parseJson } from '../../lib/api';
import { hasTrustedAdminOrigin } from '../../lib/adminAuth';

test('bounded JSON parsing validates and strips unknown input', async () => {
  const request = new Request('https://zibara.store/api/example', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'ZIBARASTUDIO', role: 'injected' }),
  });
  assert.deepEqual(await parseJson(request, z.object({ name: z.string() })), { name: 'ZIBARASTUDIO' });
});

test('bounded JSON parsing rejects oversized declared payloads', async () => {
  const request = new Request('https://zibara.store/api/example', {
    method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '1000' }, body: '{}',
  });
  await assert.rejects(() => parseJson(request, z.object({}), 10), /too large/);
});

test('admin mutations reject cross-origin browser requests', () => {
  assert.equal(hasTrustedAdminOrigin(new Request('https://zibara.store/api/admin/products', { method: 'PUT', headers: { host: 'zibara.store', origin: 'https://zibara.store' } })), true);
  assert.equal(hasTrustedAdminOrigin(new Request('https://zibara.store/api/admin/products', { method: 'PUT', headers: { host: 'zibara.store', origin: 'https://attacker.example' } })), false);
});
