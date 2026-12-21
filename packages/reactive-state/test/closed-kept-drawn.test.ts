import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/typescript.ts';
import { ClosedRules } from './support/closed-rules.ts';
import { type Drawn, drawnModules } from './support/drawn-modules.ts';
import { changedBy } from './support/drawn-runs.ts';

/**
 * The closed rule of what a module keeps between calls, of modules drawn at random
 * (`drawn-modules.ts`): each is run, beside code that writes into whatever it is handed or answered
 * (`drawn-runs.ts`), and the rule must name each constant that a call of the module changed, or let
 * change — the form no row of `closed-kept.test.ts` writes among them. `REACTIVE_DRAWN_MODULES` says
 * how many to draw, of 500; of a change of the rule, draw some hundred thousand.
 */

/** How many modules are drawn, and how long each may take, with room. */
const DRAWN = Number(process.env['REACTIVE_DRAWN_MODULES'] ?? '500');
const EACH_MS = 60;

/** How many modules at least a call of which changes a constant: of fewer, the check says little. */
const CHANGED = { of: 5 } as const;

describe('the closed rule of what a module keeps between calls, of modules drawn at random', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /**
   * The constants of `drawn` the rule keeps: all of them, where the module that holds them keeps
   * anything, as a module is judged whole; and each the other module is said to keep, by its name,
   * or of a document, by its file.
   */
  function keptOf({ constants, sources }: Drawn): readonly string[] {
    const holder = sources['held.ts'] === '' ? 'module.tsx' : 'held.ts';
    using rules = new ClosedRules(api, sources);
    if (rules.keptIn(holder) !== undefined) {
      return constants;
    }
    const named = rules.keptOfOthers;
    return constants.filter(
      (name) =>
        named.includes(`${holder}#${name}`) || named.some((each) => each.startsWith(`${name}#`)),
    );
  }

  it(
    'keeps each constant a call changes',
    async () => {
      const missed: string[] = [];
      let changing = 0;
      for (let seed = 1; seed <= DRAWN; seed += 1) {
        const drawn = drawnModules(seed);
        const changed = await changedBy(drawn);
        const kept = changed.length === 0 ? changed : keptOf(drawn);
        changing += changed.length === 0 ? 0 : 1;
        missed.push(
          ...changed
            .filter((name) => !kept.includes(name))
            .map((name) => `${name} of seed ${String(seed)}: ${drawn.sources['module.tsx']}`),
        );
      }

      expect(missed).toStrictEqual([]);
      expect(changing).toBeGreaterThan(DRAWN / CHANGED.of);
    },
    30_000 + DRAWN * EACH_MS,
  );
});
