import { describe, expect, it, vi } from 'vitest';

import { localD1 } from '../src/sql/sqlite/local-d1.ts';

/**
 * A file in D1's shape holds D1's limits (100 parameters, 5 terms of a compound, a pattern of 50…)
 * by what `node:sqlite` takes of them as it opens a database, from Node 24.15: an older Node ignores
 * the option and would run what D1 refuses, so a development run would pass what a deployment
 * fails. It refuses to open there, and says which Node it takes.
 */

vi.mock(import('node:sqlite'), async (importOriginal) => {
  const real = await importOriginal();
  /** A `DatabaseSync` of a Node that has no `limits` to hold a database to: its option is not read. */
  /** What an older Node's database says of itself otherwise: of `limits`, nothing. */
  const says = new Map<PropertyKey, unknown>(Object.entries({ limits: undefined }));
  class Before extends real.DatabaseSync {
    constructor(...made: ConstructorParameters<typeof real.DatabaseSync>) {
      super(...made);
      // eslint-disable-next-line no-constructor-return -- the database of a Node that has no limits.
      return new Proxy(this, {
        get: (target, name): unknown => {
          const value: unknown = says.has(name)
            ? says.get(name)
            : Reflect.get(target, name, target);
          const bound: unknown = typeof value === 'function' ? value.bind(target) : value;
          return bound;
        },
      });
    }
  }
  return { ...real, DatabaseSync: Before };
});

describe('a D1 file of a Node that holds no limits', () => {
  it('is refused, as running what D1 refuses would pass in development and fail deployed', () => {
    expect(() => localD1(':memory:')).toThrow(/Node 24\.15 or later/u);
  });
});
