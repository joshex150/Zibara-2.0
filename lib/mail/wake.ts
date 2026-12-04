import { after } from 'next/server';
import { isServerless } from '@/lib/env';

type MailWorkerHandle = { wake: () => void };

const globalWorker = globalThis as typeof globalThis & { __zibaraMailWorkerHandle?: MailWorkerHandle };

// Instrumentation and route handlers are bundled separately and don't share
// module state, so the running worker is found through globalThis.
export function registerMailWorkerHandle(handle: MailWorkerHandle | undefined) {
  globalWorker.__zibaraMailWorkerHandle = handle;
}

/**
 * New mail is waiting. A long-running server's worker picks it up at once.
 * On serverless hosts there is no worker, so the queue is drained right after
 * the current response is sent; outside a request (a script) the daily cron
 * picks it up instead.
 */
export function wakeMailWorker() {
  const handle = globalWorker.__zibaraMailWorkerHandle;
  if (handle) {
    handle.wake();
    return;
  }
  if (!isServerless()) return;
  try {
    after(async () => {
      const { drainMail } = await import('@/lib/mail/worker');
      await drainMail();
    });
  } catch {
    // Not inside a request.
  }
}
