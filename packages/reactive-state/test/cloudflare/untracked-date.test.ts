import { runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../../src/program.ts';
import { authority } from './helpers.ts';
import { withEngine } from './todo-app-database.ts';

/**
 * The watch of what is untracked inside a Durable Object's isolate, as workerd runs it: the global
 * `Date` is watched there — every date it makes the platform's, naming it, its statics the same, a
 * subclass and a clone as the platform's — and a session's render of a date of no argument is
 * counted timed of its root, by the read, as on Node, while one of a date of a value is not.
 */

const BUILD = 'b_untracked_date';

/** A root that renders the time as a library makes it, or a date of a value. */
function rootOf(component: string, made: () => Date): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate: (_props: unknown, $: RenderScope) => $.h('time', null, made().toISOString()),
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

const STAMP = rootOf('components/stamp', () => new Date());
const EPOCH = rootOf('components/epoch', () => new Date(0));

/** A subclass, as an application or a library writes one. */
class Stamp extends Date {}

describe('the watched `Date`, in workerd', () => {
  it('makes the platform’s dates, as the platform’s `Date` does', async () => {
    const shown = await runInDurableObject(authority(), () => {
      const made = new Date(5);
      const cloned = structuredClone(made);
      return {
        cloned: cloned instanceof Date && cloned.constructor === Date && cloned.getTime() === 5,
        constructor: made.constructor === Date && Date.prototype.constructor === Date,
        instance: made instanceof Date && new Date() instanceof Date,
        length: Date.length,
        name: Date.name,
        statics: Date.parse('1970-01-01T00:00:00.005Z') === 5 && Date.UTC(1970, 0, 1) === 0,
        subclass: new Stamp(0) instanceof Stamp && new Stamp(0).constructor === Stamp,
        // eslint-disable-next-line unicorn/new-for-builtins -- the call itself, as code may write it
        text: typeof Date(),
      };
    });

    expect(shown).toStrictEqual({
      cloned: true,
      constructor: true,
      instance: true,
      length: 7,
      name: 'Date',
      statics: true,
      subclass: true,
      text: 'string',
    });
  });

  it('times a session’s render of a date of no argument, and of a value not', async () => {
    // Over the test application's database, which neither root reads.
    const timed = await withEngine(
      authority(),
      { buildId: BUILD, programs: [STAMP, EPOCH] },
      async (engine) => {
        const { sessionId } = await engine.login('alice');
        for (const root of [STAMP, EPOCH]) {
          await engine.render(sessionId, { build: BUILD, component: root.component, props: {} });
        }
        return (await engine.stats()).follow.timed;
      },
    );

    expect(timed).toStrictEqual({ [STAMP.component]: { 'new Date()': 1 } });
  });
});
