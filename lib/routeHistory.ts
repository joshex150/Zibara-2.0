// Session-scoped navigation history. Lets "Go back" buttons target the last
// page that is actually different from the current one — the native
// history.back() can land on the very same URL (duplicate pushes, direct
// links, shared tabs), which feels broken.

const STORAGE_KEY = 'zibara_route_history';
const MAX_ENTRIES = 25;

const read = (): string[] => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
};

const write = (stack: string[]) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stack.slice(-MAX_ENTRIES)));
  } catch {
    // Session storage unavailable (private mode quotas) — tracking degrades gracefully.
  }
};

export function recordRoute(path: string) {
  const stack = read();
  if (stack[stack.length - 1] !== path) {
    stack.push(path);
    write(stack);
  }
}

// Returns the most recent route different from `current` and rewinds the
// stack to it (pop semantics, like the browser back button). Null when the
// visitor landed here directly and there is nowhere earlier to go.
export function consumeBackRoute(current: string): string | null {
  const stack = read();
  while (stack.length && stack[stack.length - 1] === current) stack.pop();
  write(stack);
  return stack.length ? stack[stack.length - 1] : null;
}
