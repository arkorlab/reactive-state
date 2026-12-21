/* eslint sonarjs/no-empty-test-file: "off" -- The shared suite registers the cases, once for each back end. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { onTestFinished } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import { BOARD_BACK_ENDS, type BoardBackEnd } from './support/back-ends.ts';
import { type BackEnd, sharedChildrenCases } from './support/shared-children.ts';

/**
 * Shared children on Node (`support/shared-children.ts`), of the cases over each back end
 * (`support/back-ends.ts`): the test application's tables in D1, which the authority follows.
 */

/**
 * How a case runs on Node, of the engines `open` makes: each over a database of memory, or — kept
 * — of a file of a directory of its own, removed as the test ends, which a restart opens again.
 */
function onNode(open: BoardBackEnd['open']): BackEnd['within'] {
  return async (body) => {
    const files = new WeakMap<AuthorityEngine, string>();
    await body({
      engine: async (registry, kept = false) => {
        if (!kept) return open(registry);
        const directory = await mkdtemp(path.join(tmpdir(), 'reactive-children-'));
        onTestFinished(async () => {
          await rm(directory, { force: true, recursive: true });
        });
        const filename = path.join(directory, 'authority.db');
        const engine = await open({ ...registry, filename });
        files.set(engine, filename);
        return engine;
      },
      restarted: async (engine, registry) => {
        const filename = files.get(engine);
        if (filename === undefined) throw new Error('The engine’s database is of memory alone.');
        await engine.close();
        const again = await open({ ...registry, filename });
        files.set(again, filename);
        return again;
      },
    });
  };
}

for (const { name, open, store } of BOARD_BACK_ENDS) {
  sharedChildrenCases({ name, store, within: onNode(open) });
}
