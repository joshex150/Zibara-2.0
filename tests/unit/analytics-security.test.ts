import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function routeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = join(directory, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === 'route.ts' ? [full] : [];
  });
}

test('every admin analytics route, and every handler in it, checks for an admin first', () => {
  const files = routeFiles(join(process.cwd(), 'app/api/admin/analytics'));
  assert.ok(files.length >= 14, `found ${files.length}`);
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const handlers = [...source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\([^)]*\)[^{]*\{\s*([^\n]*)/g)];
    const reports = [...source.matchAll(/export const (GET) = reportRoute\(/g)];
    assert.ok(handlers.length + reports.length > 0, `${file} has no handlers`);
    for (const [, method, firstLine] of handlers) assert.match(firstLine, /await requireAdmin\(request\)/, `${file} ${method}`);
  }
  // Report routes are built by reportRoute, which has to check first too.
  const wrapper = readFileSync(join(process.cwd(), 'lib/analytics/http.ts'), 'utf8');
  assert.match(wrapper, /return async function GET\(request: NextRequest\) \{\s*const authError = await requireAdmin\(request\); if \(authError\) return authError;/);
});

test('the public collector never touches order, customer or admin data', () => {
  for (const file of ['app/api/analytics/collect/route.ts', 'app/api/analytics/replay/route.ts', 'lib/analytics/ingest.ts']) {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    assert.doesNotMatch(source, /models\/(Order|Admin|MailContact|CustomOrder)'/, file);
  }
});
