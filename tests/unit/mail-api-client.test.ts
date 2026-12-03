import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mailApi } from '../../components/admin/mail/shared';

function answerWith(t: TestContext, body: string, status: number) {
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status }));
}

test('a server failure shows a reference that can be found in the logs', async (t) => {
  answerWith(t, JSON.stringify({ success: false, error: 'The request could not be completed.', code: 'INTERNAL_ERROR', reference: '3f2a9c1d-1111-4222-8333-444455556666' }), 500);
  await assert.rejects(mailApi('/api/admin/mail/overview'), (error: Error & { code?: string }) => {
    assert.equal(error.message, 'The request could not be completed. Reference: 3f2a9c1d');
    assert.equal(error.code, 'INTERNAL_ERROR');
    return true;
  });
});

test('an error meant for the admin reads exactly as the server wrote it', async (t) => {
  answerWith(t, JSON.stringify({ success: false, error: 'Template not found.', code: 'NOT_FOUND' }), 404);
  await assert.rejects(mailApi('/api/admin/mail/templates/x'), { message: 'Template not found.' });
});

test('an answer that is not from our API says so, with its status', async (t) => {
  answerWith(t, '<html>Application failed to respond</html>', 502);
  await assert.rejects(mailApi('/api/admin/mail/overview'), { message: 'The server sent an unexpected response (HTTP 502). Please try again shortly.' });
});

test('a crash before our error handling, with an empty body, is told apart too', async (t) => {
  answerWith(t, '', 500);
  await assert.rejects(mailApi('/api/admin/mail/overview'), { message: 'The server sent an unexpected response (HTTP 500). Please try again shortly.' });
});

test('a successful answer returns its data and total', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ success: true, data: [1, 2] }), { status: 200, headers: { 'X-Total-Count': '40' } }));
  assert.deepEqual(await mailApi('/api/admin/mail/contacts'), { data: [1, 2], total: 40 });
});
