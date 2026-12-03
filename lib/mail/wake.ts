type MailWorkerHandle = { wake: () => void };

const globalWorker = globalThis as typeof globalThis & { __zibaraMailWorkerHandle?: MailWorkerHandle };

// Instrumentation and route handlers are bundled separately and don't share
// module state, so the running worker is found through globalThis.
export function registerMailWorkerHandle(handle: MailWorkerHandle | undefined) {
  globalWorker.__zibaraMailWorkerHandle = handle;
}

export function wakeMailWorker() {
  globalWorker.__zibaraMailWorkerHandle?.wake();
}
