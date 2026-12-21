import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  callsForCompile,
  outsideOf,
  placesToWatch,
  slashed,
  sourcesOutside,
} from '../src/vite/watched.ts';

/**
 * What Vite's plugin watches in `vite dev`, in the form Vite's watcher reports a path — separated by
 * `/` on each platform, Windows's too, where the compile names each file it read by `\` — and which
 * of it is outside Vite's root, which its watcher is told of after each compile.
 */

describe('the paths the Vite plugin watches', () => {
  it("names a path of Windows's as Vite's watcher reports it, and leaves a POSIX path as it is", () => {
    expect(slashed(String.raw`C:\app\src\components\counter.reactive.tsx`, '\\')).toBe(
      'C:/app/src/components/counter.reactive.tsx',
    );
    expect(slashed('/app/src/components/counter.reactive.tsx', '/')).toBe(
      '/app/src/components/counter.reactive.tsx',
    );
  });

  it('tells the watcher of what is outside its root, but in no `node_modules`', () => {
    const root = path.resolve('/workspace/app');
    const watched = new Set([
      path.join(root, 'src/components/counter.reactive.tsx'),
      path.resolve('/workspace/node_modules/framework/react.ts'),
      path.resolve('/workspace/shared/format.ts'),
      path.resolve('/workspace/tsconfig.base.json'),
    ]);

    expect(outsideOf(root, watched)).toStrictEqual([
      path.resolve('/workspace/shared/format.ts'),
      path.resolve('/workspace/tsconfig.base.json'),
    ]);
  });

  it('tells the watcher of the sources whole where its root does not hold them', () => {
    const root = path.resolve('/workspace/app');

    // A monorepo's package of components, beside the application.
    expect(sourcesOutside(root, path.resolve('/workspace/shared/components'))).toStrictEqual([
      slashed(path.resolve('/workspace/shared/components')),
    ]);
    // Sources the root holds are watched already, and so is the root itself.
    expect(sourcesOutside(root, path.join(root, 'src'))).toStrictEqual([]);
    expect(sourcesOutside(root, root)).toStrictEqual([]);
  });

  it('compiles on a change of what the last compile read, or of a source added, never of its outputs', () => {
    const root = path.resolve('/workspace/app');
    const dirs = { outDir: path.join(root, '.reactive'), srcDir: path.join(root, 'src') };
    const watched = new Set([path.join(root, 'src/hooks/use-title.ts')]);
    const of = (file: string, event: string, running = false): boolean =>
      callsForCompile(dirs, watched, { event, file: path.join(root, file), running });

    expect(of('src/hooks/use-title.ts', 'update')).toBe(true);
    expect(of('src/lib/unread.ts', 'update')).toBe(false);
    expect(of('src/components/fresh.reactive.tsx', 'create')).toBe(true);
    expect(of('src/components/gone.reactive.tsx', 'delete')).toBe(true);
    expect(of('app/middleware.ts', 'create')).toBe(false);
    expect(of('.reactive/components/counter.root.tsx', 'update')).toBe(false);
    // While a compile runs, which may have read past the change: any change but of what it writes.
    expect(of('src/lib/unread.ts', 'update', true)).toBe(true);
    expect(of('.reactive/components/counter.root.tsx', 'update', true)).toBe(false);
  });

  it('watches what is there, and the nearest directory of what is not yet, but never one that holds the root', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'reactive-state-watched-'));
    try {
      const root = path.join(workspace, 'app');
      const beside = path.join(workspace, 'beside');
      await mkdir(beside);
      await writeFile(path.join(workspace, 'tsconfig.base.json'), '{}');

      expect(
        placesToWatch(root, [
          path.join(workspace, 'tsconfig.base.json'),
          path.join(beside, 'format.ts'),
          // Of the workspace's own directory, which holds the root, and of one that is not there.
          path.join(workspace, 'shared.ts'),
          path.join(workspace, 'missing/format.ts'),
        ]),
      ).toStrictEqual([path.join(workspace, 'tsconfig.base.json'), beside]);
      // Of a directory not there yet either: the nearest there is, which the creation is in.
      expect(placesToWatch(root, [path.join(beside, 'new/deeper/format.ts')])).toStrictEqual([
        beside,
      ]);
    } finally {
      await rm(workspace, { force: true, recursive: true });
    }
  });
});
