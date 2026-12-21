import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import { Engine } from '../src/authority/node-engine.ts';
import { type ComponentProgram, PROTOCOL_VERSION } from '../src/program.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { localD1 } from '../src/sql/sqlite/local-d1.ts';
import { textOf } from './support/frames.ts';
import { BUILD, open, quiet, viewTokenOf } from './support/shared-fixture.ts';

/** Only recently observed or actively followed views stay current after commits. */
const DAY_MS = 86_400_000;
type Following = 'none' | 'stopped' | 'active';

/** A matching commit after the requested idle interval, with a fresh authenticated session. */
async function changedView(elapsed: number, following: Following) {
  let now = Date.UTC(2026, 9, 17);
  const { ask, asked, engine } = await open({ clock: () => now });
  await ask('/boards/p1');
  if (following !== 'none') {
    const stream = await engine.followShared(await viewTokenOf(engine, 'p1'));
    onTestFinished(stream.stop);
    if (following === 'stopped') stream.stop();
  }
  await quiet(engine);
  const before = await engine.stats();
  const requests = asked.length;
  now += elapsed;
  const { sessionId } = await engine.login('alice');
  await engine.operate(sessionId, {
    args: [{ json: 't1' }, { json: 'changed after retention' }],
    build: BUILD,
    module: 'actions/admin',
    name: 'setTodoTitle',
    operationId: 'retention-write',
  });
  await quiet(engine);
  return { asked, before, engine, requests };
}

describe('shared views after their observation retention', () => {
  it.each(['none', 'stopped'] as const)(
    'lets go of an expired view whose following is %s before regenerating it',
    async (following) => {
      const { asked, before, engine, requests } = await changedView(DAY_MS + 1, following);

      await expect(engine.stats()).resolves.toMatchObject({
        generations: before.generations,
        sharedEvaluations: before.sharedEvaluations,
        sharedViews: 0,
      });
      expect(asked).toHaveLength(requests);
    },
  );

  it.each([
    { elapsed: DAY_MS, following: 'none' },
    { elapsed: 2 * DAY_MS, following: 'active' },
  ] as const)('keeps a current view with $following following after $elapsed', async (scenario) => {
    const { asked, before, engine, requests } = await changedView(
      scenario.elapsed,
      scenario.following,
    );

    await expect.poll(async () => (await engine.stats()).generations).toBe(before.generations + 2);
    expect(asked).toHaveLength(requests + 2);
  });
});

/**
 * The same of a write behind the authority's back, which the fixture's operations are not: such a
 * write is a commit once the authority has read its log, and a view nobody asked for in a day keeps
 * that log read no more. An operation's writes are read of the log as it ends, and that commit
 * marks, or lets go of, every view the authority keeps, whenever the view was last asked for. An
 * application of its own: a card in D1 (`localD1`), a route every visitor shares that shows it, and
 * one that reads no table.
 */

const cards = sqliteTable('cards', { id: text().primaryKey(), title: text().notNull() });
const schema = { cards };
const CARDS_DDL = 'CREATE TABLE cards (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)';
const CARDS_SEED = "INSERT INTO cards VALUES ('c1', 'First')";
const FOLLOWED_BUILD = 'b_followed_views';
/**
 * How often the authority reads the log: long enough that no timer of its own fires while a test
 * runs, which moves the clock and asks for the read itself (`pollExternal`).
 */
const POLL_MS = 60_000;
/** Less than the while between two looks for the views nobody asked for (`SWEEP_MS`). */
const WITHIN_A_SWEEP_MS = 30_000;

/** A route every visitor shares, of no param, of the root `component`. */
function sharedRoute(name: string, component: string): RouteRegistration {
  return {
    blocking: true,
    middleware: [],
    page: `${name}/page.tsx`,
    params: [],
    props: {},
    root: component,
    route: `/${name}`,
    shared: true,
  };
}

/**
 * An engine of the two routes over a database of memory alone, of the card `c1`, titled `First`,
 * its log read once: how a visitor of none is answered each route, and the application's Drizzle,
 * which writes behind the authority's back.
 */
async function followedCard(clock: () => number) {
  const follow = followDrizzle(schema, { store: 'cards' });
  const local = localD1(':memory:');
  onTestFinished(() => {
    local.close();
  });
  const statements = [CARDS_DDL, CARDS_SEED, ...follow.captureSql()];
  await local.batch(statements.map((statement) => local.prepare(statement)));
  const orm = drizzle(follow.client(local) as never, { schema });
  const program = (component: string, evaluate: ComponentProgram['evaluate']): ComponentProgram => {
    return {
      buildId: FOLLOWED_BUILD,
      component,
      evaluate,
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
  };
  const engine = new Engine({
    buildId: FOLLOWED_BUILD,
    clock,
    database: followedDb(follow),
    externalPollMs: POLL_MS,
    programs: [
      program('components/card', async (_props, $) => {
        const [card] = await orm.select().from(cards).where(eq(cards.id, 'c1'));
        return $.h('p', null, card?.title ?? 'none');
      }),
      program('components/still', (_props, $) => $.h('p', null, 'still')),
    ],
    routes: [sharedRoute('card', 'components/card'), sharedRoute('still', 'components/still')],
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  const shown = async (route: string) => {
    const answer = await engine.renderShared(null, { build: FOLLOWED_BUILD, props: {}, route });
    return { kind: answer.kind, text: textOf(answer.result.tree) };
  };
  const retitle = async (title: string): Promise<void> => {
    await orm.update(cards).set({ title }).where(eq(cards.id, 'c1'));
  };
  return { engine, retitle, shown };
}

describe('shared views of tables the authority follows, after their observation retention', () => {
  it('lets go of a view asked for again past its day, though the views were looked through a moment before', async () => {
    let now = Date.UTC(2026, 9, 17);
    const { engine, retitle, shown } = await followedCard(() => now);

    await expect(shown('/card')).resolves.toStrictEqual({ kind: 'shared', text: 'First' });

    // Within its day the view keeps the log read: a write is its own by the log's interval.
    await retitle('Second');
    now += POLL_MS;
    await engine.pollExternal();

    await expect(shown('/card')).resolves.toStrictEqual({ kind: 'shared', text: 'Second' });

    // Nothing is under way for the view as the day begins: what is, holds a view past its day.
    await quiet(engine);
    // A moment short of its day, a view of no table is asked for: the views nobody asked for in a
    // day are looked for, and the card's is none yet.
    now += DAY_MS - WITHIN_A_SWEEP_MS;
    await shown('/still');
    // The day gone by: the card's view keeps the log read no more, and nothing else does.
    now += WITHIN_A_SWEEP_MS + 1;
    await retitle('Third');
    const revision = engine.revision();
    await engine.pollExternal();

    expect(engine.revision()).toBe(revision);
    // Asked for again before the views are looked through again: not as it stood, of a log nobody
    // read since.
    await expect(shown('/card')).resolves.toStrictEqual({ kind: 'shared', text: 'Third' });
  });
});
