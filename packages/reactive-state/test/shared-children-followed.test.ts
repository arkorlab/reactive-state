import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { eq } from 'drizzle-orm';
import { describe, expect, it, onTestFinished } from 'vitest';

import {
  board,
  childrenOf,
  chosen,
  counted,
  DIRTIED_BY_ITS_ROW,
  heading,
  headingsAroundWrite,
  REGISTRY,
  titleBound,
} from './support/followed-children.ts';
import { orm } from './support/todo-app/db.ts';
import { opened, reopened } from './support/todo-app/engine.ts';
import { projects, todos } from './support/todo-app/schema.ts';

/**
 * Shared children over tables in D1 the authority follows, on Node: what the suite of tables the
 * authority kept (`shared-children.test.ts`, whose cases run over D1 too) never needed. A child's
 * reads are statements of the application's Drizzle; a write reaches the authority as it reads the
 * log, not as it commits; a statement names the rows it read by its table's keys alone; and a child
 * kept while nothing follows the log is let go of.
 */

/** Past the while the memo keeps a rendering, whatever commits (`MEMO_TTL_MS`). */
const PAST_THE_MEMO_MS = 31_000;
const P1 = { child: heading.component, ids: ['p1'] } as const;
const BOARD_OF_P1 = { child: board.component, ids: ['p1'] } as const;

/** A turn of the event loop: what the authority waits before it asks what keeps a log followed. */
async function turn(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

/** A file an authority keeps its database in, of a directory removed as the test ends. */
async function authorityFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'reactive-followed-children-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.db');
}

describe('shared children over tables in D1 the authority follows', () => {
  it('renders a child read by statements of Drizzle once for two sessions, private to neither', async () => {
    const engine = await opened(REGISTRY);
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;

    const [forAlice] = await childrenOf(engine, alice, BOARD_OF_P1);
    const [forBob] = await childrenOf(engine, bob, BOARD_OF_P1);

    expect(forAlice?.tree).toMatchObject({ kind: 'element', type: 'section' });
    expect(forBob).toStrictEqual(forAlice);
    await expect(counted(engine)).resolves.toMatchObject({
      childEvaluations: 1,
      childGenerations: 1,
      childPrivate: 0,
      evaluations: { [board.component]: 1 },
    });
  });

  it('dirties a child by a followed write once the log is read, and no child that read other rows', async () => {
    const engine = await opened(REGISTRY);

    await expect(headingsAroundWrite(engine)).resolves.toStrictEqual(DIRTIED_BY_ITS_ROW);
  });

  it('dirties a child by a session’s bound write of a row it read, with no read of the log asked for', async () => {
    const engine = await opened(REGISTRY);
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    const [before] = await childrenOf(engine, bob, BOARD_OF_P1);

    // Alice's page writes the title of `t1` through its bound state: the authority's own commit.
    await titleBound(engine, alice, 'Listed by Alice');
    const [after] = await childrenOf(engine, bob, BOARD_OF_P1);

    expect(JSON.stringify(after?.tree)).toContain('Listed by Alice');
    expect(after?.child).toBe(before?.child);
    expect(after?.generation).toBeGreaterThan(before?.generation ?? 0);
  });

  it('keeps a child whose statements name their rows through a write of another table', async () => {
    const engine = await opened(REGISTRY);
    const { sessionId } = await engine.login('alice');
    const [before] = await childrenOf(engine, sessionId, P1);

    await orm.update(todos).set({ title: 'Listed' }).where(eq(todos.id, 't1'));
    await engine.poke();
    const [after] = await childrenOf(engine, sessionId, P1);

    expect(after).toStrictEqual(before);
    await expect(counted(engine)).resolves.toMatchObject({ childEvaluations: 1 });
  });

  it('evaluates again a child whose statement names no key, of a write of another project’s to-do', async () => {
    const engine = await opened(REGISTRY);
    const { sessionId } = await engine.login('alice');
    const [before] = await childrenOf(engine, sessionId, BOARD_OF_P1);

    await orm.update(todos).set({ title: 'Reviewed' }).where(eq(todos.id, 't3'));
    await engine.poke();
    const [after] = await childrenOf(engine, sessionId, BOARD_OF_P1);

    // Known precision gap: the board lists the to-dos of its project by `project_id`, which is no
    // key of the test application's `todos` — no primary key, unique constraint, foreign key or
    // index holds it (the package README, "Drizzle tables in D1": which rows) — so the statement
    // reads the table whole, and a write of `t3`, a to-do of `p2`, evaluates the board of `p1`
    // again. It renders alike, so it keeps its generation, and no host renders anything again.
    await expect(counted(engine)).resolves.toMatchObject({
      childEvaluations: 2,
      childGenerations: 1,
    });
    expect(after).toStrictEqual(before);
  });

  it('keeps a child of a text not read plainly every viewer’s where D1 answers its plan, its table read whole', async () => {
    const engine = await opened(REGISTRY);
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    const title = { child: chosen.component, ids: ['p1'] } as const;

    const [forAlice] = await childrenOf(engine, alice, title);
    const [forBob] = await childrenOf(engine, bob, title);

    expect(forBob).toStrictEqual(forAlice);
    await expect(counted(engine)).resolves.toMatchObject({ childEvaluations: 1, childPrivate: 0 });

    // The plan names the table, not the row: a write of another project evaluates it again.
    await orm.update(projects).set({ title: 'Renamed' }).where(eq(projects.id, 'p2'));
    await engine.poke();
    const [after] = await childrenOf(engine, bob, title);

    expect(after).toStrictEqual(forAlice);
    await expect(counted(engine)).resolves.toMatchObject({
      childEvaluations: 2,
      childGenerations: 1,
    });
  });

  it('lets go of a kept child once nothing keeps the log followed, and evaluates it at its next render', async () => {
    const clock = { now: Date.now() };
    const engine = await opened({ ...REGISTRY, clock: () => clock.now });
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    const [kept] = await childrenOf(engine, alice, P1);

    // While a rendering in the memo read the tables, the log is followed and the child kept.
    const [meanwhile] = await childrenOf(engine, bob, P1);

    expect(meanwhile).toStrictEqual(kept);
    await expect(counted(engine)).resolves.toMatchObject({ childEvaluations: 1 });

    // The memo lets go of every rendering; the authority finds nothing that keeps the log followed
    // a turn after its next call.
    clock.now += PAST_THE_MEMO_MS;
    await engine.stats();
    await turn();
    const [idle] = await childrenOf(engine, bob, P1);

    // Pinned as it is today, not as a settled rule (a kept shared
    // child while nothing follows the log): the child is evaluated again at the first
    // render after the idle while, where a child of tables the authority kept stayed until a commit.
    // It renders alike, so it keeps its generation.
    expect(idle).toStrictEqual(kept);
    await expect(counted(engine)).resolves.toMatchObject({
      childEvaluations: 2,
      childGenerations: 1,
    });
  });

  it('shows a write made while nothing followed the log at the child’s next render, the log unread', async () => {
    const clock = { now: Date.now() };
    const engine = await opened({ ...REGISTRY, clock: () => clock.now });
    const { sessionId } = await engine.login('alice');
    const [kept] = await childrenOf(engine, sessionId, P1);

    clock.now += PAST_THE_MEMO_MS;
    await engine.stats();
    await turn();
    // No poll reads the log while nothing follows it, and the test reads it not either.
    await orm.update(projects).set({ title: 'Renamed while idle' }).where(eq(projects.id, 'p1'));
    const [idle] = await childrenOf(engine, sessionId, P1);

    expect(JSON.stringify(idle?.tree)).toContain('Renamed while idle');
    expect(idle?.child).toBe(kept?.child);
    expect(idle?.generation).toBeGreaterThan(kept?.generation ?? 0);
  });

  it('gives a child its generation again over an authority restarted, and a new one of a write made meanwhile', async () => {
    const filename = await authorityFile();
    const first = await opened({ ...REGISTRY, filename });
    const alice = (await first.login('alice')).sessionId;
    const [kept] = await childrenOf(first, alice, BOARD_OF_P1);
    await first.close();

    // A write the board shows nothing of, while no authority runs: it renders alike.
    await orm.update(projects).set({ ownerId: 'bob' }).where(eq(projects.id, 'p1'));
    const second = await reopened({ ...REGISTRY, filename });
    const bob = (await second.login('bob')).sessionId;
    const [alike] = await childrenOf(second, bob, BOARD_OF_P1);
    await second.close();

    expect(alike).toStrictEqual(kept);

    // A write the board shows, while no authority runs.
    await orm.update(todos).set({ title: 'Listed meanwhile' }).where(eq(todos.id, 't1'));
    const third = await reopened({ ...REGISTRY, filename });
    const carol = (await third.login('carol')).sessionId;
    const [changed] = await childrenOf(third, carol, BOARD_OF_P1);

    expect(JSON.stringify(changed?.tree)).toContain('Listed meanwhile');
    expect(changed?.child).toBe(kept?.child);
    expect(changed?.generation).toBeGreaterThan(kept?.generation ?? 0);
  });
});
