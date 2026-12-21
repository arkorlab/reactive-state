import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { type Change, followChanges, followFiles } from '../src/cli/changes.ts';

/**
 * What `reactive dev` hears of the migrations' folder when it is replaced while the command runs
 * (a branch switched, `drizzle-kit` run over it), by the system's own watches: a watch of the folder
 * that went hears nothing of the one that took its place, so the folder is followed anew as the
 * root says it was replaced, by this alone and not by the restart that the change asks for, which
 * may not complete (a config that fails to be read).
 */

const WAIT = { interval: 50, timeout: 5000 } as const;
/** A test's own, past its waits. */
const TEST_TIMEOUT_MS = 20_000;
/** Longer than the system takes to tell what it was done a moment before. */
const SETTLED_MS = 400;

/** An application's root of `src` and `drizzle`, followed by the system's watches. */
function followed({ app = 'src/app' }: { app?: string } = {}) {
  const made = mkdtempSync(path.join(tmpdir(), 'reactive-recreated-'));
  const projectDir = realpathSync(made);
  mkdirSync(path.join(projectDir, 'src'));
  mkdirSync(path.join(projectDir, 'drizzle'));
  const changes: Change[] = [];
  const unfollow = followChanges(
    {
      appDir: path.join(projectDir, app),
      outDir: path.join(projectDir, '.reactive'),
      projectDir,
      srcDir: path.join(projectDir, 'src'),
    },
    (change) => {
      changes.push(change);
    },
    vi.fn(),
  );
  onTestFinished(() => {
    unfollow();
    rmSync(projectDir, { force: true, recursive: true });
  });
  return { changes, projectDir };
}

/** Waits until what was done a moment ago has been told. */
async function settled(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, SETTLED_MS);
  });
}

describe('an imported file outside the source tree', () => {
  it(
    'follows later edits after its containing directory is replaced',
    async () => {
      const { projectDir } = followed();
      const folder = path.join(projectDir, 'external');
      const file = path.join(folder, 'input.ts');
      mkdirSync(folder);
      writeFileSync(file, 'first');
      const changed = vi.fn();
      const stop = followFiles([file], changed, vi.fn());
      onTestFinished(stop);

      renameSync(folder, path.join(projectDir, 'old'));
      mkdirSync(folder);
      writeFileSync(file, 'second');
      await vi.waitFor(() => {
        expect(changed).toHaveBeenCalledWith();
      }, WAIT);
      await settled();
      changed.mockClear();
      writeFileSync(file, 'third');
      await vi.waitFor(() => {
        expect(changed).toHaveBeenCalledWith();
      }, WAIT);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('the components’ folder, replaced while it is followed', () => {
  it(
    'is followed as the one that took the place of it, of a file written there',
    async () => {
      const { changes, projectDir } = followed();
      rmSync(path.join(projectDir, 'src'), { recursive: true });
      await settled();
      mkdirSync(path.join(projectDir, 'src'));
      await settled();
      const before = changes.length;

      writeFileSync(path.join(projectDir, 'src/hello.reactive.tsx'), 'export default 1;\n');

      await vi.waitFor(() => {
        expect(changes.slice(before)).toContain('compile');
      }, WAIT);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'is followed of an app folder made after the command began, beside it',
    async () => {
      const { changes, projectDir } = followed({ app: 'app' });
      const before = changes.length;

      mkdirSync(path.join(projectDir, 'app'));
      await settled();
      writeFileSync(path.join(projectDir, 'app/page.tsx'), 'export default 1;\n');
      const mark = changes.length;

      await vi.waitFor(() => {
        expect(changes.length).toBeGreaterThan(mark);
      }, WAIT);

      expect(mark).toBeGreaterThan(before);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('the migrations’ folder, replaced while it is followed', () => {
  it(
    'is followed as the one that took the place of it, of a file written there',
    async () => {
      const { changes, projectDir } = followed();
      rmSync(path.join(projectDir, 'drizzle'), { recursive: true });
      await settled();
      mkdirSync(path.join(projectDir, 'drizzle'));
      await settled();
      const before = changes.length;

      writeFileSync(path.join(projectDir, 'drizzle/0000_first.sql'), 'SELECT 1;\n');

      await vi.waitFor(() => {
        expect(changes.length).toBeGreaterThan(before);
      }, WAIT);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'is followed as the one a move put in its place, whole',
    async () => {
      const { changes, projectDir } = followed();
      const other = path.join(projectDir, 'drizzle-next');
      mkdirSync(other);
      // A folder made whole elsewhere and moved over the old one, as a checkout does.
      writeFileSync(path.join(other, '0000_first.sql'), 'SELECT 1;\n');
      rmSync(path.join(projectDir, 'drizzle'), { recursive: true });
      renameSync(other, path.join(projectDir, 'drizzle'));
      await settled();
      const before = changes.length;

      writeFileSync(path.join(projectDir, 'drizzle/0001_second.sql'), 'SELECT 2;\n');

      await vi.waitFor(() => {
        expect(changes.length).toBeGreaterThan(before);
      }, WAIT);
    },
    TEST_TIMEOUT_MS,
  );
});
