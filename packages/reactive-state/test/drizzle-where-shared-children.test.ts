import { eq } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import { Engine } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  type Frame,
  moduleRef,
  type PartsAnswer,
  PROTOCOL_VERSION,
  type Rendered,
  type RenderResult,
  type RenderScope,
  type StateSource,
} from '../src/program.ts';
import { followedDb } from '../src/sql/index.ts';
import { openedWith } from './support/drizzle.ts';
import { clientOf } from './support/frames.ts';

/**
 * A state bound to a row of the application's tables inside the parts of a render that are not the
 * session's alone: a shared child, which a state makes the session's as any client part does, and a
 * deferred part, whose frame holds what the row holds.
 */

const BUILD = 'b_where_shared_children';
const tasks = pgTable('tasks', { id: text().primaryKey(), title: text().notNull() });
const schema = { tasks };
const SUSPENSE = moduleRef('react', 'Suspense');
const CHILD = 'components/row-child';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** Each test makes a PGlite of its own, as long as a second and more under load. */
const TEST_TIMEOUT_MS = 20_000;

/** An engine whose root `root` renders the child `CHILD`, which binds its state to the row `t1`. */
async function engineWith(
  shareable: boolean,
  root: (child: unknown, $: RenderScope) => unknown,
): Promise<{ readonly engine: Engine; readonly evaluations: () => number }> {
  const setup = await openedWith(
    schema,
    `
    CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL);
    INSERT INTO tasks VALUES ('t1', 'Write docs');
  `,
  );
  const db = followedDb(setup.follow);
  let evaluations = 0;
  const child: ComponentProgram = {
    buildId: BUILD,
    component: CHILD,
    evaluate: (_props, $) => {
      evaluations += 1;
      const { title } = db.tasks.where(eq(tasks.id, 't1'));
      return $.client({ props: {}, slots: {}, states: { title } });
    },
    protocolVersion: PROTOCOL_VERSION,
    ...(shareable && { shareable: true }),
    updaters: {},
    writable: [],
  };
  const parent: ComponentProgram = {
    buildId: BUILD,
    component: 'components/root',
    evaluate: (_props, $) => root($.h(componentRef(CHILD), {}), $),
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
  const engine = new Engine({
    buildId: BUILD,
    database: db,
    externalPollMs: IDLE_POLL_MS,
    programs: [child, parent],
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  return { engine, evaluations: () => evaluations };
}

/** What the child's states show, in `tree` with the fields of `frame`. */
function shownBy(tree: Rendered, frame: Frame): Readonly<Record<string, unknown>> {
  const { part } = clientOf(tree, CHILD);
  const values: Record<string, unknown> = {};
  for (const [key, state] of Object.entries<StateSource>(part.states)) {
    values[key] = 'field' in state ? frame.fields[state.field] : state.value;
  }
  return values;
}

/** What a deferred render's parts completed with: their trees and the frame of their fields. */
async function completed(initial: RenderResult): Promise<PartsAnswer> {
  const result = await initial.parts;
  if (result?.ok !== true) throw new Error('No deferred part completed.');
  return result.value;
}

describe('a state bound to a row, inside a part not the session’s alone', () => {
  it(
    'makes a shared child the session’s, each session shown what the row holds',
    async () => {
      const { engine, evaluations } = await engineWith(true, (child, $) =>
        $.h('section', null, child),
      );
      const shown: unknown[] = [];
      for (const user of ['alice', 'bob']) {
        const session = (await engine.login(user)).sessionId;
        const { frame, status, tree } = await engine.render(session, {
          build: BUILD,
          component: 'components/root',
          props: {},
        });

        expect(status).toBe('rendered');

        shown.push(shownBy(tree, frame));
      }
      const stats = (await engine.stats()) as unknown as Record<string, unknown>;

      expect(shown).toStrictEqual([{ title: 'Write docs' }, { title: 'Write docs' }]);
      // Its client part holds a state: the child is rendered for each session, never once for all.
      expect(Number(stats['childPrivate'])).toBeGreaterThan(0);
      expect(evaluations()).toBeGreaterThanOrEqual(2);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'shows what the row holds in a deferred part, in the frame of its parts',
    async () => {
      const { engine } = await engineWith(false, (child, $) =>
        $.h(SUSPENSE, { fallback: 'Loading' }, child),
      );
      const session = (await engine.login('alice')).sessionId;
      const initial = await engine.render(session, {
        build: BUILD,
        component: 'components/root',
        defer: true,
        props: {},
      });

      expect(initial.frame.deferred).toBe(true);
      expect(JSON.stringify(initial.tree)).toContain('Loading');

      const { frame, parts } = await completed(initial);
      const shown = Object.values(parts).map((tree) => shownBy(tree, frame));

      expect(shown).toStrictEqual([{ title: 'Write docs' }]);
    },
    TEST_TIMEOUT_MS,
  );
});
