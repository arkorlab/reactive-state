import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Engine } from '../src/authority/index.ts';
import type { LocalD1 } from '../src/sql/sqlite/local-d1.ts';
import {
  childrenOf,
  chosen,
  counted,
  heading,
  qualified,
  REGISTRY,
} from './support/followed-children.ts';
import { fresh } from './support/todo-app/database.ts';
import { connect, orm } from './support/todo-app/db.ts';
import { reopened } from './support/todo-app/engine.ts';
import { counters } from './support/todo-app/schema.ts';

/**
 * Shared children over a D1 that answers no plan of a statement, as D1 in production may refuse
 * `EXPLAIN`. The rule is that of a render every visitor shares (the package README, "Drizzle tables
 * in D1": a D1 that answers no `EXPLAIN`): a statement of no plan reads every followed table whole,
 * and the render stays every visitor's only where each such statement's words say it reads followed
 * tables alone — a text read plainly, each table it names one the schema holds, named with the
 * schema `main`. Of any other, a `WITH` among them, or a table named with no schema, which a
 * temporary table or a view of that name could be, it is the request's: such a child is rendered
 * for each session. In a file of
 * its own: the test application's one follow keeps the plans it was answered, and no other suite's
 * statement was planned here.
 */

/** What a D1 that refuses an `EXPLAIN` runs in its place: a statement of a table there is not. */
const REFUSED = 'SELECT * FROM "refused EXPLAIN"';
const P1 = ['p1'] as const;

/** `local`, as a D1 that refuses every `EXPLAIN`. */
function refusing(local: LocalD1): LocalD1 {
  return {
    ...local,
    prepare: (statement) => local.prepare(/^EXPLAIN\b/u.test(statement) ? REFUSED : statement),
  };
}

/** An engine of the application over a database made anew, which refuses every `EXPLAIN`. */
async function unplanned(): Promise<Engine> {
  vi.spyOn(console, 'warn').mockImplementation(() => {
    // The client's warning of a D1 that answers no plan, which this one does on purpose.
  });
  connect(refusing(await fresh()));
  return reopened(REGISTRY);
}

describe('shared children over a D1 that answers no plan', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps a child of statements read plainly every viewer’s, of every followed table read whole', async () => {
    const engine = await unplanned();
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    const title = { child: qualified.component, ids: P1 };

    const [forAlice] = await childrenOf(engine, alice, title);
    const [forBob] = await childrenOf(engine, bob, title);

    expect(forAlice?.tree).toMatchObject({ kind: 'element', type: 'h1' });
    expect(forBob).toStrictEqual(forAlice);
    await expect(counted(engine)).resolves.toMatchObject({ childEvaluations: 1, childPrivate: 0 });

    // No plan names the row it read, nor its table: a write of any followed table evaluates it
    // again, here of a counter. It renders alike, and keeps its generation.
    await orm.update(counters).set({ count: 5 }).where(eq(counters.id, 'main'));
    await engine.poke();
    const [after] = await childrenOf(engine, bob, title);

    expect(after).toStrictEqual(forAlice);
    await expect(counted(engine)).resolves.toMatchObject({
      childEvaluations: 2,
      childGenerations: 1,
    });
  });

  it('renders a child of a table named with no schema for each session: its name may be another’s', async () => {
    const engine = await unplanned();
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    const title = { child: heading.component, ids: P1 };

    await expect(childrenOf(engine, alice, title)).resolves.toStrictEqual([]);
    await expect(childrenOf(engine, bob, title)).resolves.toStrictEqual([]);
    // Evaluated for every viewer once, found the request's, and then for each session.
    await expect(counted(engine)).resolves.toMatchObject({
      childEvaluations: 1,
      childPrivate: 1,
      evaluations: { [heading.component]: 3 },
    });
  });

  it('renders a child of a text not read plainly for each session: no word of it says what it reads', async () => {
    const engine = await unplanned();
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    const title = { child: chosen.component, ids: P1 };

    await expect(childrenOf(engine, alice, title)).resolves.toStrictEqual([]);
    await expect(childrenOf(engine, bob, title)).resolves.toStrictEqual([]);
    // Evaluated for every viewer once, found the request's, and then for each session.
    await expect(counted(engine)).resolves.toMatchObject({
      childEvaluations: 1,
      childPrivate: 1,
      evaluations: { [chosen.component]: 3 },
    });
  });
});
