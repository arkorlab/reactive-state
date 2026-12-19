import {
  type FSWatcher,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { type Change, followChanges } from '../src/cli/changes.ts';

/**
 * What `reactive dev` follows of an application whose components are the root's own (`src: '.'`,
 * no `src` folder beside the app): watch the root for its own files and source directory changes.
 * Each source directory gets a recursive watch; installed packages, build output and data do not.
 */

/** One call of `watch`, and what it was given. */
interface Watched {
  readonly directory: string;
  readonly recursive: boolean;
  readonly listener: (event: string, name: string | null) => void;
  readonly close: ReturnType<typeof vi.fn>;
}

/** An application of components in its root, followed by watches that only say what they are given. */
function followed() {
  const projectDir = mkdtempSync(path.join(tmpdir(), 'reactive-root-sources-'));
  onTestFinished(() => {
    rmSync(projectDir, { force: true, recursive: true });
  });
  for (const dir of ['app', 'node_modules', '.next', '.data', '.reactive'])
    mkdirSync(path.join(projectDir, dir));
  const watched: Watched[] = [];
  const changes: Change[] = [];
  const unfollow = followChanges(
    {
      appDir: path.join(projectDir, 'app'),
      outDir: path.join(projectDir, '.reactive'),
      projectDir,
      srcDir: projectDir,
    },
    (change) => {
      changes.push(change);
    },
    vi.fn(),
    (directory, { recursive }, listener) => {
      const close = vi.fn();
      watched.push({ close, directory, listener, recursive });
      return { close, on: vi.fn() } as unknown as FSWatcher;
    },
  );
  return { changes, projectDir, unfollow, watched };
}

describe('the root of an application whose components are in it', () => {
  it('installs recursive watches only on source folders', () => {
    const { projectDir, watched } = followed();

    expect(watched.map(({ directory, recursive }) => [directory, recursive])).toStrictEqual([
      [projectDir, false],
      [path.join(projectDir, 'app'), true],
    ]);
  });

  it.each([
    ['components', 'compile'],
    [null, 'start'],
  ])('follows a source directory created after startup (%s)', (name, expected) => {
    const { changes, projectDir, watched } = followed();
    const directory = path.join(projectDir, 'components');
    mkdirSync(directory);
    watched.find((each) => !each.recursive)?.listener('rename', name);

    const added = watched.find((each) => each.directory === directory);
    added?.listener('change', 'hello.reactive.tsx');

    expect(changes).toStrictEqual([expected, 'compile']);
    expect(added?.recursive).toBe(true);
  });

  it('replaces stale watches after a rename with no filename', () => {
    const { changes, projectDir, watched } = followed();
    const root = watched.find((each) => !each.recursive);
    const app = path.join(projectDir, 'app');
    const removed = path.join(projectDir, 'removed');
    mkdirSync(removed);
    root?.listener('rename', 'removed');
    const previous = watched.filter((each) => each.recursive);
    rmSync(removed, { recursive: true });
    rmSync(app, { recursive: true });
    mkdirSync(app);

    root?.listener('rename', null);
    const fresh = watched.filter((each) => each.recursive && each.close.mock.calls.length === 0);
    fresh[0]?.listener('change', 'page.tsx');

    expect(previous.map(({ close }) => close.mock.calls.length)).toStrictEqual([1, 1]);
    expect(fresh.map(({ directory }) => directory)).toStrictEqual([app]);
    expect(changes).toStrictEqual(['compile', 'start', 'compile']);
  });

  it('discovers a page added inside a linked app directory', async () => {
    const parent = mkdtempSync(path.join(tmpdir(), 'reactive-linked-app-'));
    const projectDir = path.join(parent, 'project');
    const target = path.join(parent, 'shared-app');
    const appDir = path.join(projectDir, 'app');
    mkdirSync(projectDir);
    mkdirSync(target);
    symlinkSync(target, appDir, 'dir');
    symlinkSync(path.join(parent, 'missing'), path.join(projectDir, 'dangling'), 'dir');
    const told = vi.fn();
    const stop = followChanges(
      { appDir, outDir: path.join(projectDir, '.reactive'), projectDir, srcDir: projectDir },
      told,
      vi.fn(),
    );
    try {
      writeFileSync(path.join(target, 'page.tsx'), 'export default function Page() {}');
      await vi.waitFor(() => {
        expect(told).toHaveBeenCalledWith('compile');
      });
    } finally {
      stop();
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('ends both watches as the command ends', () => {
    const { unfollow, watched } = followed();

    unfollow();

    expect(watched.map(({ close }) => close.mock.calls.length)).toStrictEqual([1, 1]);
  });

  it('tells a change of `.env` as one that starts the authority again, and of a file as a compile', () => {
    const { changes, watched } = followed();
    const root = watched.find((each) => !each.recursive);

    root?.listener('change', 'hello.reactive.tsx');
    root?.listener('change', '.env');

    expect(changes).toStrictEqual(['compile', 'start']);
  });

  it.each([
    '.data/pglite/base/16384/2619',
    '.data/authority/state.sqlite',
    '.next/cache/webpack/client-development/0.pack',
    'node_modules/react/index.js',
    '.git/index',
    '.reactive/hello.authority.mts',
  ])('tells nothing of a write of %s, which no source is in', (name) => {
    const { changes, watched } = followed();

    watched.find((each) => !each.recursive)?.listener('change', name);

    expect(changes).toStrictEqual([]);
  });

  it('tells a component as one that is compiled, beside what it leaves out', () => {
    const { changes, watched } = followed();

    watched.find((each) => !each.recursive)?.listener('change', 'components/hello.reactive.tsx');
    watched.find((each) => !each.recursive)?.listener('change', '.next/cache/x');
    watched.find((each) => !each.recursive)?.listener('rename', null);

    expect(changes).toStrictEqual(['compile', 'start']);
  });
});
