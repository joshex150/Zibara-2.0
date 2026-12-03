import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type AcceptedEmail = {
  id: string;
  key: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
};

export type MockFault =
  | { status: number; name?: string; message?: string; headers?: Record<string, string> }
  // Closes the connection without answering. Nothing was accepted.
  | { reset: true }
  // Never answers, so the caller's timeout has to fire. Nothing was accepted.
  | { hang: true }
  // Accepts the email and then loses the answer. This is the case a retry must
  // not turn into a second email.
  | { acceptThenReset: true };

export type MockRequest = { key?: string; to: string; subject: string };

const sendJson = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
};

const readBody = (request: IncomingMessage) => new Promise<string>((resolve, reject) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  request.on('error', reject);
});

/**
 * A real HTTP server that behaves like Resend's send endpoint, including its
 * idempotency rules: the same key and body replays the first answer, the same
 * key with a different body gets a 409, and a key still in progress gets a
 * different 409. Tests go through the real fetch code path, so there's no
 * test-only branch in the code being tested.
 */
export class MockResend {
  /** Every email actually accepted. Replays don't appear twice here. */
  accepted: AcceptedEmail[] = [];
  /** Every request received, whatever happened to it. */
  requests: MockRequest[] = [];
  latencyMs = 0;
  quotaHeaders: Record<string, string> = {};

  private server: Server | null = null;
  private fault: ((request: MockRequest) => MockFault | null | undefined) | null = null;
  private byKey = new Map<string, { bodyHash: string; id?: string; inFlight: boolean }>();
  private sockets = new Set<import('node:net').Socket>();

  async start(port = 0): Promise<string> {
    this.server = createServer((request, response) => {
      this.handle(request, response).catch((error) => sendJson(response, 500, { name: 'application_error', message: String(error) }));
    });
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }

  reset() {
    this.accepted = [];
    this.requests = [];
    this.fault = null;
    this.latencyMs = 0;
    this.quotaHeaders = {};
    this.byKey.clear();
  }

  /** Decides per request what goes wrong. Return nothing to behave normally. */
  setFault(fault: ((request: MockRequest) => MockFault | null | undefined) | null) {
    this.fault = fault;
  }

  /** Fails every request the same way until cleared. */
  failAll(fault: MockFault) {
    this.fault = () => fault;
  }

  /** Fails only the next `count` requests. */
  failNext(count: number, fault: MockFault) {
    let remaining = count;
    this.fault = () => (remaining-- > 0 ? fault : null);
  }

  acceptedFor(to: string) {
    return this.accepted.filter((email) => email.to === to);
  }

  /** Addresses that received more than one email: the thing that must not happen. */
  duplicates(): string[] {
    const counts = new Map<string, number>();
    for (const email of this.accepted) counts.set(email.to, (counts.get(email.to) || 0) + 1);
    return [...counts.entries()].filter(([, count]) => count > 1).map(([to]) => to);
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    const url = request.url || '';
    // Lets a chaos run in another process read what happened and inject faults.
    if (request.method === 'GET' && url === '/__log') return sendJson(response, 200, { accepted: this.accepted.map(({ id, to, subject, key, headers }) => ({ id, to, subject, key, headers })), requests: this.requests.length });
    if (request.method === 'POST' && url === '/__latency') {
      this.latencyMs = Number(JSON.parse(await readBody(request)).ms) || 0;
      return sendJson(response, 200, { ok: true });
    }
    if (request.method === 'POST' && url === '/__reset') {
      this.reset();
      return sendJson(response, 200, { ok: true });
    }
    if (request.method !== 'POST' || url !== '/emails') return sendJson(response, 404, { name: 'not_found', message: 'Not found' });

    if (!String(request.headers.authorization || '').startsWith('Bearer ')) {
      return sendJson(response, 401, { name: 'missing_api_key', message: 'Missing API key' });
    }
    const raw = await readBody(request);
    const body = JSON.parse(raw);
    const key = request.headers['idempotency-key'] as string | undefined;
    const descriptor: MockRequest = { key, to: body.to, subject: body.subject };
    this.requests.push(descriptor);

    const fault = this.fault?.(descriptor) ?? null;
    if (fault && 'status' in fault) return sendJson(response, fault.status, { name: fault.name, message: fault.message || 'Mock failure' }, fault.headers);
    if (fault && 'reset' in fault) {
      request.socket.destroy();
      return undefined;
    }
    if (fault && 'hang' in fault) return undefined;

    const bodyHash = createHash('sha256').update(raw).digest('hex');
    if (key) {
      const seen = this.byKey.get(key);
      if (seen) {
        if (seen.bodyHash !== bodyHash) return sendJson(response, 409, { name: 'invalid_idempotent_request', message: 'Same idempotency key used with a different request body.' });
        if (seen.inFlight) return sendJson(response, 409, { name: 'concurrent_idempotent_requests', message: 'Same idempotency key used while original request is still in progress.' });
        return sendJson(response, 200, { id: seen.id }, this.quotaHeaders);
      }
      this.byKey.set(key, { bodyHash, inFlight: true });
    }
    if (this.latencyMs) await new Promise((resolve) => setTimeout(resolve, this.latencyMs));

    const id = randomUUID();
    this.accepted.push({ id, key: key || '', ...body });
    if (key) this.byKey.set(key, { bodyHash, id, inFlight: false });
    if (fault && 'acceptThenReset' in fault) {
      request.socket.destroy();
      return undefined;
    }
    return sendJson(response, 200, { id }, this.quotaHeaders);
  }
}
