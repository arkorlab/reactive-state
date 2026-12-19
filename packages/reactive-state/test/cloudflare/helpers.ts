import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { onTestFinished, vi } from 'vitest';

import { Committer } from '../../src/authority/commits.ts';
import type { AuthorityEngine } from '../../src/authority/engine.ts';
import type { AuthorityRpc } from '../../src/client/contract.ts';
import type { AuthorityObject, AuthorityStats } from '../../src/cloudflare/index.ts';
import type {
  FieldReceipt,
  Json,
  OperationArgument,
  OperationReceipt,
  RenderResult,
  Result,
  RootRequest,
  Value,
} from '../../src/program.ts';
import { type EventReader, readEvents } from '../support/event-stream.ts';
import { clientOf } from '../support/frames.ts';
import { connect } from '../support/todo-app/db.ts';
import { BUILD, INCREMENT, SET_TITLE } from '../support/todo-app/programs.ts';
import { fresh } from './todo-app-database.ts';

/**
 * The object's stub, its RPC methods typed as the contract types them, in place of workerd's own
 * types for them: those type each answer again as what an RPC can carry, and a rendered tree — a
 * type made of itself — is deeper than the checker follows.
 */
export type AuthorityStub = AuthorityRpc & {
  readonly poke: () => Promise<Result<null>>;
  readonly stats: () => Promise<AuthorityStats>;
} & DurableObjectStub;

/** The counter `main`, which anyone signed in may count. */
export const COUNTER: RootRequest = {
  build: BUILD,
  component: 'components/counter',
  props: { id: 'main' },
};
/**
 * The page of the project `p1`, with `t1` of its todos selected: Alice owns the project, and Bob is
 * a member who may edit it.
 */
export const PROJECT: RootRequest = {
  build: BUILD,
  component: 'components/project',
  props: { filter: 'all', projectId: 'p1', selectedId: 't1' },
};
/** The editor of the item the project's page selects, which it renders for whoever may edit it. */
export const EDITOR = 'components/todo-editor';

/**
 * An object of `namespace`'s own, as an application's server reaches it: by a name no other test's
 * object has, since storage outlives a test within its file. The alarm it arms is deleted when the
 * test finishes, so that none fires on its own while another test runs; and then no D1 is left
 * connected — an object of the test application connects one as it starts, which the deletion
 * itself starts of an object no call did — so that the test after it makes its own.
 */
function ownObject(namespace: DurableObjectNamespace): AuthorityStub {
  // Every RPC method of the object is one of the contract's (`AuthorityRpc`), `stats` or `poke`.
  const stub = namespace.getByName(`authority-${crypto.randomUUID()}`) as unknown as AuthorityStub;
  onTestFinished(async () => {
    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.deleteAlarm();
    });
    connect(undefined);
  });
  return stub;
}

/**
 * An object of the test application of its own, as an application's server reaches it —
 * `namespace`'s, the Worker's `AUTHORITY` unless given — of the suite's D1 made anew for the test
 * before the object is handed out (`fresh`), which it connects as it starts. As an authority of
 * Node's (`started()`), it has read the log once before it is handed out: the first read of an
 * object that kept no place in the log is a commit of every table. One D1 a test: a second object
 * of it is reached by a name of its own of the same namespace.
 */
export async function opened(namespace = env.AUTHORITY): Promise<AuthorityStub> {
  await fresh();
  const stub = ownObject(namespace);
  valueOf(await stub.poke());
  return stub;
}

/**
 * An object of the test application of its own, for its storage alone, which a suite runs code of
 * its own over (`runInDurableObject`): no D1 is made for it, and none of its RPC methods is typed —
 * an object to call is `opened()`'s.
 */
export function authority(): DurableObjectStub {
  return ownObject(env.AUTHORITY);
}

/**
 * Runs `callback` inside the object `stub` names, with the object itself, as `runInDurableObject`
 * does: through the stub's type that names the object's class, which `AuthorityStub` leaves out.
 */
export async function inObject<R>(
  stub: AuthorityStub,
  callback: (instance: AuthorityObject, state: DurableObjectState) => Promise<R> | R,
): Promise<R> {
  return runInDurableObject(stub as unknown as DurableObjectStub<AuthorityObject>, callback);
}

/** A result's value; a refusal fails the test with what the authority said. */
export function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`${String(result.status)} ${result.code}: ${result.message}`);
  }
  return result.value;
}

/** A session of `user`'s. */
export async function signIn(stub: AuthorityStub, user: string): Promise<string> {
  return valueOf(await stub.login(user)).sessionId;
}

/** Alice's session, the owner of every project but `p3`, and Bob's, a member who may edit them. */
export async function signedIn(
  stub: AuthorityStub,
): Promise<{ readonly alice: string; readonly bob: string }> {
  return { alice: await signIn(stub, 'alice'), bob: await signIn(stub, 'bob') };
}

/** The binding `component` writes its state `key` with, in a rendered root that renders it once. */
export function bindingOf(rendered: RenderResult, component: string, key: string): string {
  const state = clientOf(rendered.tree, component).part.states[key];
  const binding = state !== undefined && 'field' in state ? state.binding : undefined;
  if (binding === undefined) {
    throw new Error(`${component} has no binding for ${key}.`);
  }
  return binding;
}

/** What `write` writes: the counter `main` counted up by one, unless told otherwise. */
interface WriteInput {
  /** The root rendered for the binding, and the component in it whose state `key` is written. */
  readonly root?: RootRequest;
  readonly component?: string;
  readonly key?: string;
  readonly operationId?: string;
  readonly updaterId?: string;
  /** What a `set` writes; none for an update the authority computes. */
  readonly value?: Value;
  readonly captures?: Readonly<Record<string, Json>>;
}

/** One write as a page makes it: the root rendered for the session, then a write under its binding. */
export async function write(
  stub: AuthorityStub,
  session: string,
  input: WriteInput = {},
): Promise<Result<FieldReceipt>> {
  const { component = COUNTER.component, key = 'count', root = COUNTER } = input;
  const rendered = valueOf(await stub.render(session, root));
  return stub.update(session, {
    binding: bindingOf(rendered, component, key),
    operationId: input.operationId ?? crypto.randomUUID(),
    updaterId: input.updaterId ?? INCREMENT,
    ...(input.value !== undefined && { value: input.value }),
    ...(input.captures !== undefined && { captures: input.captures }),
  });
}

/** `t1`'s title, written through the project page's editor, as its text input writes it. */
export async function retitle(
  stub: AuthorityStub,
  session: string,
  title: string,
): Promise<Result<FieldReceipt>> {
  return write(stub, session, {
    component: EDITOR,
    key: 'title',
    root: PROJECT,
    updaterId: SET_TITLE,
    value: title,
  });
}

/** A server operation of the test application's `actions/todos`, as its server sends one. */
export async function operate(
  stub: AuthorityStub,
  session: string,
  call: {
    readonly name: string;
    readonly args: readonly OperationArgument[];
    readonly operationId?: string;
  },
): Promise<Result<OperationReceipt>> {
  return stub.operate(session, {
    args: call.args,
    build: BUILD,
    module: 'actions/todos',
    name: call.name,
    operationId: call.operationId ?? crypto.randomUUID(),
  });
}

/** A form's entries, as a server operation is sent them. */
export function form(entries: Readonly<Record<string, string>>): OperationArgument {
  return { form: Object.entries(entries) };
}

/** A value, as a server operation is sent it. */
export function json(value: Json): OperationArgument {
  return { json: value };
}

/**
 * The counter `root` — `main` unless given — counted up by one by `engine` itself, as the object's
 * own calls count it: rendered, then written under the binding the render issued.
 */
export async function countWith(
  engine: AuthorityEngine,
  session: string,
  root: RootRequest = COUNTER,
): Promise<FieldReceipt> {
  const rendered = await engine.render(session, root);
  return engine.update(session, {
    binding: bindingOf(rendered, root.component, 'count'),
    operationId: crypto.randomUUID(),
    updaterId: INCREMENT,
  });
}

/**
 * The session's event stream for a rendered root, by its frame's subscription — cancelled when the
 * test finishes if it is not before.
 */
export async function subscribe(
  stub: AuthorityStub,
  session: string,
  subscription: string,
): Promise<EventReader> {
  const stream = valueOf(await stub.events(session, subscription));
  const events = readEvents(new Response(stream));
  onTestFinished(async () => {
    await events.cancel();
  });
  return events;
}

/**
 * What each commit made from now on names, as its listeners hear it (`CommitEvent.changed`): the
 * records it wrote, by `table:id`, and none of a change of a table whole. Of every engine of this
 * isolate, the objects' among them, until the test finishes.
 */
export function commitsHeard(): () => readonly (readonly string[])[] {
  const commit = vi.spyOn(Committer.prototype, 'commit');
  onTestFinished(() => {
    commit.mockRestore();
  });
  return () => {
    return commit.mock.results.flatMap((result) =>
      result.type === 'return' ? [result.value.changed] : [],
    );
  };
}
