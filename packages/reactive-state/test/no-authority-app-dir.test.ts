import type * as Fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { compileNoAuthorityProject } from '../src/no-authority/compile-project.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

/**
 * The `app` directory a bundler's plugin compiles of, found as the App Router finds it, where a
 * directory under the root `app` cannot be read — the build's user may stat a link's target it may
 * not list: passed over, as the App Router's walk and the digest's pass over one, and the search
 * for a file of the root `app` goes on. The file system answers as such a directory would, as this
 * suite's user reads every directory.
 */

// A compile of its own, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

/** The name of each directory no read of this suite may list. */
const UNREADABLE = 'zz-private';

vi.mock(import('node:fs'), async (importOriginal) => {
  const actual = await importOriginal();
  const readdirSync = ((directory: Fs.PathLike, ...rest: unknown[]) => {
    if (path.basename(String(directory)) === UNREADABLE) {
      throw Object.assign(new Error(`EACCES: permission denied, scandir '${String(directory)}'`), {
        code: 'EACCES',
      });
    }
    return (actual.readdirSync as (...args: unknown[]) => unknown)(directory, ...rest);
  }) as typeof actual.readdirSync;
  return { ...actual, default: { ...actual, readdirSync }, readdirSync };
});

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

describe('the `app` directory of a plugin’s compile, of a directory it cannot read', () => {
  const apps: Application[] = [];

  afterAll(async () => {
    for (const each of apps.splice(0)) {
      await removed(each);
    }
  });

  it('is passed over, and the rest of the root `app` is searched for a file', async () => {
    const app = await noAuthorityApp(PACKAGE);
    apps.push(app);
    const root = path.join(app.root, 'app');
    await mkdir(path.join(root, 'docs'), { recursive: true });
    await writeFile(path.join(root, 'docs', 'page.tsx'), 'export default function Page() {}\n');
    // Listed after `docs`, so read before it.
    await mkdir(path.join(root, UNREADABLE));

    await expect(compileNoAuthorityProject({ projectDir: app.root })).resolves.toMatchObject({
      appDir: root,
    });
  });
});
