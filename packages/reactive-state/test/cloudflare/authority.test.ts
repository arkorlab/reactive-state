import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { type AuthorityNamespace, bindingClient } from '../../src/client/index.ts';
import { authorityObject } from '../../src/cloudflare/index.ts';
import { EventStreams } from '../../src/cloudflare/stream.ts';
import {
  type ComponentProgram,
  fieldKey,
  type Json,
  type PartsAnswer,
  PROTOCOL_VERSION,
  type RenderResult,
  type RenderScope,
  type Result,
  type RootRequest,
} from '../../src/program.ts';
import { requireUser } from '../../src/server/index.ts';
import { clientOf, clientsIn, textOf } from '../support/frames.ts';
import { SCHEMA_3_DATABASE } from '../support/schema-3.ts';
import { orm } from '../support/todo-app/db.ts';
import {
  ADD_ESTIMATE,
  application,
  BUILD,
  counterProgram,
  SET_CAN_EDIT,
  SET_COUNT,
  SET_TITLE,
} from '../support/todo-app/programs.ts';
import { counterRow, membershipRow, todoRow } from '../support/todo-app/rows.ts';
import { counters, todos } from '../support/todo-app/schema.ts';
import { suspendedWorkspaceProgram } from '../support/todo-app/workspace.ts';
import {
  authority,
  bindingOf,
  COUNTER,
  countWith,
  EDITOR,
  form,
  inObject,
  json,
  opened,
  operate,
  PROJECT,
  retitle,
  signedIn,
  signIn,
  subscribe,
  valueOf,
  write,
} from './helpers.ts';
import { withEngine } from './todo-app-database.ts';

/**
 * The authority as a Durable Object of the test application of Drizzle in D1, as the Worker
 * exports it (`worker.ts`): renders, writes and operations over its RPC, their refusals, the event
 * stream a page follows its root by, and its storage of an earlier schema. Each test makes the
 * suite's D1 anew, of the seed, as it opens its object (`opened()`), whose first read of the log —
 * a commit of every table — is made before the test's own calls, as on Node.
 */

/** Waits `ms` on a timer, as code that waits on I/O before it reads does. */
async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** A program of the test build with no state, for a suite that runs a component of its own. */
function program(
  component: string,
  evaluate: (props: Readonly<Record<string, Json>>, $: RenderScope) => unknown,
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

/** The root of a component of the test build that takes no props. */
function rootOf(component: string): RootRequest {
  return { build: BUILD, component, props: {} };
}

/** The ids of the todos a project's page lists, in its order. */
function listed(rendered: RenderResult): readonly (string | null)[] {
  return clientsIn(rendered.tree, 'components/todo-row').map((row) => row.key);
}

/** The key a frame holds a field of `t1`, the to-do the project's page selects, under: of its row. */
function selectedField(field: 'completed' | 'estimate' | 'title'): string {
  return fieldKey(todoRow('p1', 't1')[field]);
}

/** The workspace with its summary inside a `<Suspense>`, for p1, asked to defer. */
const SUSPENDED: RootRequest = {
  build: BUILD,
  component: suspendedWorkspaceProgram.component,
  defer: true,
  props: { projectId: 'p1' },
};

describe('the authority as a Durable Object', () => {
  it('answers a render asked to defer, and the parts it deferred after it on the same call, on a stream of their own', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');

    const rendered = valueOf(await stub.render(alice, SUSPENDED));

    expect(rendered.frame.deferred).toBe(true);
    expect(rendered.partsStream).toBeInstanceOf(ReadableStream);

    const answered = JSON.parse(
      await new Response(rendered.partsStream).text(),
    ) as Result<PartsAnswer>;
    const parts = valueOf(answered);

    expect(JSON.stringify(parts.parts)).toContain('確定した集計');
    expect(parts.frame.revision).toBe(rendered.frame.revision);

    // The binding client reads them off the stream, as an application's server takes them.
    const name = `authority-${crypto.randomUUID()}`;
    const namespace = {
      getByName: () => env.AUTHORITY.getByName(name),
    } as unknown as AuthorityNamespace;
    const client = bindingClient(namespace);
    const bob = valueOf(await client.login('bob')).sessionId;
    const taken = valueOf(await client.render(bob, SUSPENDED));
    const later = valueOf((await taken.parts) ?? answered);

    expect(taken.frame.deferred).toBe(true);
    expect(JSON.stringify(later.parts)).toContain('確定した集計');
  });

  it('signs a user in, and renders a page’s root and every component its tree renders, with the frame it is shown at', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');

    const rendered = valueOf(await stub.render(alice, PROJECT));

    expect(rendered.status).toBe('rendered');
    expect(textOf(rendered.tree)).toContain('確定した集計: 未完了 2 件 / 完了 0 件');
    expect(listed(rendered)).toStrictEqual(['t1', 't2']);
    expect(clientOf(rendered.tree, EDITOR).part.states).toMatchObject({
      draft: { value: '' },
      title: { binding: expect.any(String), field: selectedField('title'), set: SET_TITLE },
    });
    // The first read of the log is a commit: the first render is of revision 1.
    expect(rendered.frame).toMatchObject({
      buildId: BUILD,
      fields: {
        [fieldKey(membershipRow('p1', 'p1-bob').canEdit)]: true,
        [selectedField('estimate')]: 2,
        [selectedField('title')]: '一覧を作る',
      },
      operations: [],
      revision: 1,
    });
    expect(rendered.frame.subscription).not.toBe('');
  });

  it('renders the root a subscription names again for a page’s view, and answers a view no part reads with its refusal', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    const first = valueOf(
      await stub.render(alice, {
        build: BUILD,
        component: 'components/workspace-project',
        props: { filter: 'all', projectId: 'p1', selectedId: 't1' },
      }),
    );
    const [instance = ''] = Object.keys(first.frame.view);

    const viewed = valueOf(
      await stub.view(alice, {
        subscription: first.frame.subscription,
        view: {
          [instance]: { d0: { filter: 'done' }, d1: { selectedId: 't2', showDetails: true } },
        },
      }),
    );
    const refused = await stub.view(alice, {
      subscription: first.frame.subscription,
      view: { [instance]: { d0: { filter: 1 } } },
    });

    expect(first.frame.view).toStrictEqual({
      [instance]: { d0: { filter: 'all' }, d1: { selectedId: 't1', showDetails: true } },
    });
    expect(viewed.frame.view).toStrictEqual({
      [instance]: { d0: { filter: 'done' }, d1: { selectedId: 't2', showDetails: true } },
    });
    expect(clientOf(viewed.tree, EDITOR).key).toBe('t2');
    expect(refused).toMatchObject({ code: 'INVALID_VIEW', ok: false, status: 400 });
  });

  it('answers a root the session may not see with its status and no tree, and one without a session with nothing to follow', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');

    const signedOut = valueOf(await stub.render(null, PROJECT));
    const refused = valueOf(
      await stub.render(alice, { ...PROJECT, props: { filter: 'all', projectId: 'p3' } }),
    );

    expect(signedOut).toMatchObject({
      frame: { fields: {}, operations: [], subscription: '' },
      status: 'unauthenticated',
      tree: null,
    });
    // A root refused is followed all the same: access may come back.
    expect(refused).toMatchObject({ frame: { fields: {} }, status: 'forbidden', tree: null });
    expect(refused.frame.subscription).not.toBe('');
  });

  it('commits a `set` and an `apply`, and answers a resent write with its first receipt', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    const rendered = valueOf(await stub.render(alice, PROJECT));
    const estimate = {
      binding: bindingOf(rendered, EDITOR, 'useEstimate#0.estimate'),
      captures: { step: 5 },
      operationId: 'op-estimate',
      updaterId: ADD_ESTIMATE,
    };

    const set = valueOf(
      await stub.update(alice, {
        binding: bindingOf(rendered, EDITOR, 'title'),
        operationId: 'op-title',
        updaterId: SET_TITLE,
        value: '一覧を直す',
      }),
    );
    const applied = valueOf(await stub.update(alice, estimate));
    const resent = valueOf(await stub.update(alice, estimate));
    const after = valueOf(await stub.render(alice, PROJECT));

    // After the first read of the log, each write commits twice: its own commit, and the one the
    // log tells of it.
    expect(set).toStrictEqual({
      committedRevision: 2,
      deduplicated: false,
      operationId: 'op-title',
    });
    expect(applied).toStrictEqual({
      committedRevision: 4,
      deduplicated: false,
      operationId: 'op-estimate',
    });
    expect(resent).toStrictEqual({ ...applied, deduplicated: true });
    // `addEstimate(2, 5)`, once.
    expect(after.frame).toMatchObject({
      fields: { [selectedField('estimate')]: 7, [selectedField('title')]: '一覧を直す' },
      operations: ['op-estimate', 'op-title'],
      revision: 5,
    });
    await expect(stub.stats()).resolves.toMatchObject({
      commits: 5,
      deduplicated: 1,
      revision: 5,
      // A `set` of a followed row writes the value as sent and runs no updater (`fields.ts`): the
      // `apply` alone runs one.
      updaterRuns: 1,
    });
  });

  it('counts what a bound write did', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    valueOf(await write(stub, alice, { captures: { by: 2 } }));

    const stats = await stub.stats();

    // After the first read of the log, the write commits twice: its own commit, and the one the log
    // tells of it.
    expect(stats).toMatchObject({
      buildId: BUILD,
      commits: 3,
      operations: 1,
      renders: 1,
      revision: 3,
      streams: 0,
      updaterRuns: 1,
    });
  });

  it('refuses a write to a record there is not, and makes none', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    // The counter, rendered for an id no record has: its state binds a field of no record.
    const ghost = valueOf(await stub.render(alice, { ...COUNTER, props: { id: 'ghost' } }));

    const refused = await stub.update(alice, {
      binding: bindingOf(ghost, COUNTER.component, 'count'),
      operationId: 'op-ghost',
      updaterId: SET_COUNT,
      value: 5,
    });

    expect(ghost.frame.fields).toStrictEqual({ [fieldKey(counterRow('ghost').count)]: 0 });
    // A followed row's refusal names its table.
    expect(refused).toStrictEqual({
      code: 'NOT_FOUND',
      message: 'There is no such row of counters.',
      ok: false,
      status: 404,
    });
    // The records are the application's, in its D1: its counters as the seed made them.
    await expect(
      orm.select({ id: counters.id }).from(counters).orderBy(asc(counters.id)),
    ).resolves.toStrictEqual([{ id: 'main' }, { id: 'other' }]);
    // The first read of the log's alone.
    await expect(stub.stats()).resolves.toMatchObject({ commits: 1, revision: 1 });
  });

  it('runs a resent operation once, answering its first receipt, and refuses its id for another', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    const call = {
      args: [json('p1'), form({ title: 'あとで' })],
      name: 'createTodo',
      operationId: 'op-create',
    };

    const first = valueOf(await operate(stub, alice, call));
    const again = valueOf(await operate(stub, alice, call));
    const other = await operate(stub, alice, {
      ...call,
      args: [json('p1'), form({ title: '別' })],
    });
    const after = valueOf(await stub.render(alice, PROJECT));

    // An operation of the application's tables answers no revision of its own; its write is the
    // commit the log tells of it, after the first read of the log's.
    expect(first).toMatchObject({ committedRevision: null, deduplicated: false, result: null });
    expect(again).toStrictEqual({ ...first, deduplicated: true });
    expect(other).toMatchObject({ code: 'OPERATION_REUSED', ok: false, status: 409 });
    expect(listed(after)).toHaveLength(3);
    await expect(stub.stats()).resolves.toMatchObject({
      commits: 2,
      deduplicated: 1,
      operationRuns: 1,
    });
  });

  it('refuses an operation its own checks reject, with their message, and commits nothing of it', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    const call = {
      args: [json('p1'), form({ title: '  ' })],
      name: 'createTodo',
      operationId: 'op-empty',
    };

    const first = await operate(stub, alice, call);
    const again = await operate(stub, alice, call);
    const after = valueOf(await stub.render(alice, PROJECT));

    expect(first).toStrictEqual({
      code: 'OPERATION_REJECTED',
      message: 'title must contain 1..200 characters',
      ok: false,
      status: 422,
    });
    // Kept as the operation's answer: a resend is refused alike, and runs nothing again.
    expect(again).toStrictEqual(first);
    // The first read of the log's alone.
    expect(after.frame.revision).toBe(1);
    expect(listed(after)).toStrictEqual(['t1', 't2']);
    await expect(stub.stats()).resolves.toMatchObject({
      commits: 1,
      deduplicated: 1,
      operationRuns: 1,
    });
  });

  it('answers each refusal of a render as a failed result that keeps its status and code', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');

    await expect(stub.login('mallory')).resolves.toMatchObject({
      code: 'INVALID_USER',
      ok: false,
      status: 400,
    });
    await expect(
      stub.render(alice, { ...PROJECT, component: 'components/missing' }),
    ).resolves.toStrictEqual({
      code: 'UNKNOWN_COMPONENT',
      message: 'There is no such component.',
      ok: false,
      status: 404,
    });
    await expect(stub.render(alice, { ...PROJECT, build: 'b_other' })).resolves.toMatchObject({
      code: 'BUILD_MISMATCH',
      status: 409,
    });
    // A root that names no build: what the authority runs of it could be of any.
    await expect(
      stub.render(alice, { component: PROJECT.component, props: PROJECT.props } as RootRequest),
    ).resolves.toMatchObject({ code: 'INVALID_ROOT', status: 400 });
  });

  it('answers each refusal of a write as a failed result that keeps its status and code', async () => {
    const stub = await opened();
    const { alice, bob } = await signedIn(stub);
    const title = bindingOf(valueOf(await stub.render(alice, PROJECT)), EDITOR, 'title');
    const sent = { binding: title, operationId: 'op-taken', updaterId: SET_TITLE, value: '一' };
    valueOf(await stub.update(alice, sent));

    // Another session's binding, and one tampered with.
    await expect(stub.update(bob, { ...sent, operationId: 'op-bob' })).resolves.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(
      stub.update(alice, { ...sent, binding: `${title}x`, operationId: 'op-forged' }),
    ).resolves.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(stub.update(alice, { ...sent, value: '二' })).resolves.toMatchObject({
      code: 'OPERATION_REUSED',
      status: 409,
    });
    // A `set` sent with no value, as a client that dropped it on the way would send it.
    await expect(
      stub.update(alice, { binding: title, operationId: 'op-unsent', updaterId: SET_TITLE }),
    ).resolves.toMatchObject({ code: 'INVALID_OPERATION', status: 400 });
    await expect(operate(stub, alice, { args: [], name: 'missing' })).resolves.toMatchObject({
      code: 'UNKNOWN_OPERATION',
      status: 404,
    });
    await expect(
      operate(stub, alice, { args: [json('p3')], name: 'completeProject' }),
    ).resolves.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('refuses, as the Worker loads, a program of another protocol or build, a module that is none, and a database of no follow', () => {
    const given = application;
    const { programs } = application;
    const otherProtocol = [...programs, { ...counterProgram, protocolVersion: 1 }];
    const otherBuild = [...programs, { ...counterProgram, buildId: 'b_other', component: 'other' }];
    const noModule = { 'actions/todos': 'todos' } as unknown as typeof application.operations;

    expect(() => authorityObject({ ...given, programs: otherProtocol })).toThrow(
      'was compiled for protocol 1',
    );
    expect(() => authorityObject({ ...given, programs: otherBuild })).toThrow(
      'is of build b_other',
    );
    expect(() => authorityObject({ ...given, operations: noModule })).toThrow(
      'are not a module the authority can run',
    );
    expect(() => authorityObject({ ...given, database: {} as typeof given.database })).toThrow(
      "The authority is given the application's database of its follows",
    );
  });

  it('refuses a session that signed out, and its bindings with it', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    const rendered = valueOf(await stub.render(alice, PROJECT));

    await expect(stub.logout(alice)).resolves.toStrictEqual({ ok: true, value: null });

    await expect(
      stub.update(alice, {
        binding: bindingOf(rendered, EDITOR, 'title'),
        operationId: 'after',
        updaterId: SET_TITLE,
        value: 'x',
      }),
    ).resolves.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
    await expect(stub.render(alice, PROJECT)).resolves.toMatchObject({
      value: { status: 'unauthenticated', tree: null },
    });
    await expect(stub.logout(alice)).resolves.toMatchObject({ ok: false, status: 401 });
  });
});

/** The tables an object's storage holds, by name: none of Cloudflare's or SQLite's own. */
function tablesOf(sql: SqlStorage): readonly string[] {
  return Array.from(
    sql.exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name",
    ),
    (row) => row.name,
  );
}

describe('the object’s storage, as the authority before this one left it', () => {
  it('is brought up from schema 3 as the object starts again: its revision read on from, and the tables of its records and its log let go of', async () => {
    const stub = await opened();
    // The object's tables those of schema 3, with their rows, as the authority before this one
    // left them; and the object started again, which opens them.
    await inObject(stub, (_instance, state) => {
      const { sql } = state.storage;
      for (const name of tablesOf(sql)) {
        sql.exec(`DROP TABLE ${name}`);
      }
      for (const statement of SCHEMA_3_DATABASE) {
        sql.exec(statement);
      }
    });
    await evictDurableObject(stub);

    const alice = await signIn(stub, 'alice');
    const rendered = valueOf(await stub.render(alice, PROJECT));
    const kept = await inObject(stub, (_instance, state) => {
      const { sql } = state.storage;
      return {
        schema: sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'schema'").one()
          .value,
        tables: tablesOf(sql),
      };
    });
    const revision = (await stub.stats()).revision;
    valueOf(await stub.poke());

    // Its records, of tables an authority kept, its log of changes and the rest no authority reads
    // now are let go of, in the object's storage as in a file — the test application's tables are
    // its own, in D1 — and the tables it lacked are made. What the migration holds of sessions and
    // receipts is `engine.test.ts`'s, whose clock is within the day Alice's session of schema 3
    // lasts.
    expect(kept).toStrictEqual({
      schema: '7',
      tables: [
        'artifacts',
        'children',
        'ended',
        'meta',
        'operations',
        'personal_views',
        'sessions',
        'views',
      ],
    });
    // Alice's project, of the application's tables in D1.
    expect(listed(rendered)).toStrictEqual(['t1', 't2']);
    // Its revision read on from: the first read of the application's log is the fourth.
    expect(revision).toBe(3);
    await expect(stub.stats()).resolves.toMatchObject({ revision: 4 });
  });
});

describe('the event stream', () => {
  it('opens with a comment at once, which a client reads as no event', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    const rendered = valueOf(await stub.render(alice, PROJECT));

    // The page shows what the root renders: the stream has nothing to say but that it is open.
    const stream = valueOf(await stub.events(alice, rendered.frame.subscription));
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    const { value } = await reader.read();
    await reader.cancel();

    expect(value).toBe(': open\n\n');
  });

  it('says at once that the root renders something newer than the page shows', async () => {
    const stub = await opened();
    const { alice, bob } = await signedIn(stub);
    const stale = valueOf(await stub.render(bob, PROJECT));
    valueOf(await retitle(stub, alice, '一覧を直す'));

    const events = await subscribe(stub, bob, stale.frame.subscription);
    const first = await events.next();

    // The write's own commit, and the one the log tells of it, after the first read of the log's.
    expect(first).toStrictEqual({
      data: { frame: { digest: expect.any(String), revision: 3 } },
      event: 'frame',
    });
  });

  it('says nothing as it opens for a page that shows what the root renders, then each newer render a commit makes', async () => {
    const stub = await opened();
    const { alice, bob } = await signedIn(stub);
    const rendered = valueOf(await stub.render(bob, PROJECT));
    const events = await subscribe(stub, bob, rendered.frame.subscription);

    valueOf(await retitle(stub, alice, '一覧を直す'));
    const next = await events.next();
    // The page renders its root again itself, once an event says there is something newer.
    const again = valueOf(await stub.render(bob, PROJECT));

    // Of the write's own commit, after the first read of the log's; the page renders again after
    // the commit the log tells of it.
    expect(next).toStrictEqual({
      data: { frame: { digest: expect.any(String), revision: 2 } },
      event: 'frame',
    });
    expect(again.frame).toMatchObject({
      fields: { [selectedField('title')]: '一覧を直す' },
      revision: 3,
    });
  });

  it('says nothing of a commit that changed nothing the root read', async () => {
    const stub = await opened();
    const { alice, bob } = await signedIn(stub);
    const rendered = valueOf(await stub.render(bob, PROJECT));
    const events = await subscribe(stub, bob, rendered.frame.subscription);

    // The counter, and another project's todos: nothing the page of `p1` shows. A statement that
    // names no key depends on its table, so the second renders the page again, which says nothing
    // of it all the same.
    valueOf(await write(stub, alice));
    valueOf(await operate(stub, alice, { args: [json('p2')], name: 'completeProject' }));
    valueOf(await retitle(stub, alice, '一覧を直す'));
    const next = await events.next();

    // The retitle's own commit: after the first read of the log's, the counter's two and the
    // completion's one.
    expect(next).toStrictEqual({
      data: { frame: { digest: expect.any(String), revision: 5 } },
      event: 'frame',
    });
  });

  it('says so when another session takes the reader’s editing away, which renders the todo read-only', async () => {
    const stub = await opened();
    const { alice, bob } = await signedIn(stub);
    const rendered = valueOf(await stub.render(bob, PROJECT));
    const events = await subscribe(stub, bob, rendered.frame.subscription);

    valueOf(
      await write(stub, alice, {
        component: 'components/member-editor',
        key: 'canEdit',
        root: PROJECT,
        updaterId: SET_CAN_EDIT,
        value: false,
      }),
    );
    const next = await events.next();
    const after = valueOf(await stub.render(bob, PROJECT));

    // After the first read of the log's: the write's own commit, and the one the log tells of it.
    expect(next).toStrictEqual({
      data: { frame: { digest: expect.any(String), revision: 3 } },
      event: 'frame',
    });
    expect(clientsIn(after.tree, EDITOR)).toHaveLength(0);
    expect(clientsIn(after.tree, 'components/todo-readonly')).toHaveLength(1);
  });

  it('renders the root again for a commit it depends on, and for no other', async () => {
    const seen = await withEngine(authority(), {}, async (engine) => {
      const { sessionId: alice } = await engine.login('alice');
      const { sessionId: bob } = await engine.login('bob');
      const { subscription } = (await engine.render(bob, PROJECT)).frame;
      const stream = await new EventStreams(engine).open(bob, subscription);
      const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
      await reader.read();
      const renders = vi.spyOn(engine, 'watch');
      const next = reader.read();
      const complete = async (projectId: string): Promise<void> => {
        await engine.operate(alice, {
          args: [{ json: projectId }],
          build: BUILD,
          module: 'actions/todos',
          name: 'completeProject',
          operationId: `op-${projectId}`,
        });
      };

      // A statement that names no key depends on its table, so a completion of another project's
      // to-dos is a commit this page depends on too: the commit it does not depend on is of another
      // table, the counter's.
      await countWith(engine, alice);
      await wait(50);
      const afterOthers = renders.mock.calls.length;
      await complete('p1');
      const { value } = await next;
      await reader.cancel();
      return { afterOthers, afterP1: renders.mock.calls.length, value };
    });

    expect(seen).toStrictEqual({
      afterOthers: 0,
      afterP1: 1,
      // After the first read of the log's and the counter's two, the commit the log tells of the
      // completion.
      value: expect.stringMatching(
        /^event: frame\ndata: \{"frame":\{"digest":"[^"]+","revision":4\}\}\n\n$/u,
      ),
    });
  });

  it('sends `revoked` once the session signs out, and ends', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    const rendered = valueOf(await stub.render(alice, PROJECT));
    const events = await subscribe(stub, alice, rendered.frame.subscription);

    valueOf(await stub.logout(alice));
    const ending = await events.next();

    // At the revision the session ended at: a render of the root from before it is the refused one's.
    expect(ending).toStrictEqual({
      data: { code: 'UNAUTHENTICATED', error: 'Sign in first.', revision: expect.any(Number) },
      event: 'revoked',
    });
    expect((ending.data as { revision: number }).revision).toBeGreaterThanOrEqual(
      rendered.frame.revision,
    );
    await expect(events.next()).rejects.toThrow('The event stream ended.');
    await expect(stub.stats()).resolves.toMatchObject({ streams: 0 });
  });

  it('sends `revoked` once the session expires, with nothing committed, and ends', async () => {
    const stub = await opened();
    const bob = await signIn(stub, 'bob');
    const rendered = valueOf(await stub.render(bob, PROJECT));
    // A day's session, shortened to half a second: long enough to open the stream within it.
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec('UPDATE sessions SET expires = ? WHERE id = ?', Date.now() + 500, bob);
    });
    const events = await subscribe(stub, bob, rendered.frame.subscription);

    const ending = await events.next();

    // At the revision the session ended at: a render of the root from before it is the refused one's.
    expect(ending).toStrictEqual({
      data: { code: 'UNAUTHENTICATED', error: 'Sign in first.', revision: expect.any(Number) },
      event: 'revoked',
    });
    expect((ending.data as { revision: number }).revision).toBeGreaterThanOrEqual(
      rendered.frame.revision,
    );
    await expect(events.next()).rejects.toThrow('The event stream ended.');
    await expect(stub.stats()).resolves.toMatchObject({ streams: 0 });
  });

  it('ends without `revoked` where the root fails to render, for the browser to open it again', async () => {
    let failing = false;
    const flaky = program('test/flaky', async (_props, $) => {
      await requireUser();
      const [main] = await orm
        .select({ count: counters.count })
        .from(counters)
        .where(eq(counters.id, 'main'));
      if (failing) {
        throw new Error('broken');
      }
      return $.h('p', null, main?.count ?? 0);
    });
    const read = await withEngine(
      authority(),
      { programs: [...application.programs, flaky] },
      async (engine) => {
        const { sessionId } = await engine.login('alice');
        const { subscription } = (await engine.render(sessionId, rootOf('test/flaky'))).frame;
        const stream = await new EventStreams(engine).open(sessionId, subscription);
        const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
        await reader.read();
        failing = true;

        await countWith(engine, sessionId);
        return reader.read();
      },
    );

    expect(read).toStrictEqual({ done: true, value: undefined });
  });

  it('refuses a stream to a session that may not follow the root, with no stream left open', async () => {
    const stub = await opened();
    const { alice, bob } = await signedIn(stub);
    const { subscription } = valueOf(await stub.render(alice, PROJECT)).frame;

    await expect(stub.events(null, subscription)).resolves.toStrictEqual({
      code: 'UNAUTHENTICATED',
      message: 'Sign in first.',
      ok: false,
      status: 401,
    });
    // A subscription is the session's own: another's, or one tampered with, is none.
    await expect(stub.events(bob, subscription)).resolves.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(stub.events(alice, `${subscription}x`)).resolves.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(stub.stats()).resolves.toMatchObject({ streams: 0 });
  });

  it('lets go of a stream its reader cancels', async () => {
    const stub = await opened();
    const { alice, bob } = await signedIn(stub);
    const rendered = valueOf(await stub.render(bob, PROJECT));
    const events = await subscribe(stub, bob, rendered.frame.subscription);

    await expect(stub.stats()).resolves.toMatchObject({ streams: 1 });

    await events.cancel();
    // The cancel crosses the RPC by the stream's next write at the latest, which a commit that
    // changes what the root shows makes.
    valueOf(await retitle(stub, alice, '一覧を直す'));

    await expect.poll(async () => (await stub.stats()).streams).toBe(0);
  });

  it('says it is alive while nothing is committed', async () => {
    const chunks = await withEngine(authority(), {}, async (engine) => {
      const { sessionId } = await engine.login('alice');
      const { subscription } = (await engine.render(sessionId, PROJECT)).frame;
      const stream = await new EventStreams(engine, 10).open(sessionId, subscription);
      const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
      const read = [(await reader.read()).value, (await reader.read()).value];
      await reader.cancel();
      return read;
    });

    expect(chunks).toStrictEqual([': open\n\n', ': heartbeat\n\n']);
  });

  it('says it is alive on time while commits it renders the root again for change nothing it shows', async () => {
    const chunks = await withEngine(authority(), {}, async (engine) => {
      const { sessionId } = await engine.login('alice');
      const done = { filter: 'done', projectId: 'p1' };
      const { subscription } = (await engine.render(sessionId, { ...PROJECT, props: done })).frame;
      const stream = await new EventStreams(engine, 50).open(sessionId, subscription);
      const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
      await reader.read();
      const binding = bindingOf(await engine.render(sessionId, PROJECT), EDITOR, 'title');
      // One of the project's todos retitled every ten milliseconds: each commit is one the page of
      // its done todos reads — its count of those not done — and none changes what it shows.
      const stop = new AbortController();
      const writes = (async (): Promise<void> => {
        while (!stop.signal.aborted) {
          await engine.update(sessionId, {
            binding,
            operationId: crypto.randomUUID(),
            updaterId: SET_TITLE,
            value: crypto.randomUUID(),
          });
          await wait(10);
        }
      })();
      const { value } = await reader.read();
      stop.abort();
      await writes;
      await reader.cancel();
      return value;
    });

    expect(chunks).toBe(': heartbeat\n\n');
  });

  it('follows what the application’s code read after it waited on a timer', async () => {
    // Its read made after a wait: the render's context has to reach it, for the authority to answer
    // the read and note it.
    const patient = program('test/patient', async (_props, $) => {
      await requireUser();
      await wait(20);
      const [todo] = await orm
        .select({ completed: todos.completed })
        .from(todos)
        .where(eq(todos.id, 't1'));
      return $.h('p', null, todo?.completed === true ? '完了' : '未完了');
    });
    const value = await withEngine(
      authority(),
      { programs: [...application.programs, patient] },
      async (engine) => {
        const { sessionId } = await engine.login('alice');
        const { subscription } = (await engine.render(sessionId, rootOf('test/patient'))).frame;
        const stream = await new EventStreams(engine).open(sessionId, subscription);
        const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
        await reader.read();

        await engine.operate(sessionId, {
          args: [{ json: 'p1' }],
          build: BUILD,
          module: 'actions/todos',
          name: 'completeProject',
          operationId: 'op-complete',
        });
        const read = await reader.read();
        await reader.cancel();
        return read.value;
      },
    );

    // The commit the log tells of the operation's write, after the first read of the log's.
    expect(value).toMatch(
      /^event: frame\ndata: \{"frame":\{"digest":"[^"]+","revision":2\}\}\n\n$/u,
    );
  });
});
