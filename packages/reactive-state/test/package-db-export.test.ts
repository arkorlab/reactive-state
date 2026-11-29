import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Which module an application's `@arkorlab/reactive-state/db` is, by the conditions a bundler or a
 * runtime resolves the package's `exports` with: the Worker's (`workerd`) is the one of Cloudflare's
 * D1, which bundles neither `pg`, PGlite nor `node:sqlite`, and any other is the one of Node's. The
 * Worker suites import the Cloudflare module by its path, so only this settles that a deployment
 * reaches it.
 */

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const RESOLVE = "console.log(import.meta.resolve('@arkorlab/reactive-state/db'))";

/** The path from the package of what its `./db` resolves to, under `conditions`. */
function resolvedUnder(...conditions: readonly string[]): string {
  const flags = conditions.map((condition) => `--conditions=${condition}`);
  const url = execFileSync(process.execPath, [...flags, '--input-type=module', '-e', RESOLVE], {
    cwd: PACKAGE,
    encoding: 'utf8',
  }).trim();
  return path.relative(PACKAGE, fileURLToPath(url));
}

describe('the package’s `./db`', () => {
  it('is the module of Cloudflare’s D1 where the Worker’s condition is asked, and of Node’s otherwise', () => {
    expect({
      node: resolvedUnder(),
      workerd: resolvedUnder('workerd'),
    }).toStrictEqual({
      node: path.join('src', 'sql', 'db.ts'),
      workerd: path.join('src', 'cloudflare', 'db.ts'),
    });
  });
});
