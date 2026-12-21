import { clientsOwn } from '../../server/context.ts';

/**
 * The calls the D1 client (`client.ts`) makes of the binding a follow is given — `prepare`, a
 * statement's `bind`, its run, a batch — as the client's own (`clientsOwn`): what the binding reads
 * as it runs one, a transport's `fetch` of its URL, the clock and chance, is noted by no render, as
 * no render's answer holds it. Only for the span of the call: a run's answer and a batch's are
 * awaited within it — a thenable the binding answers sends as its `then` is called — and what the
 * client makes of the answer, and the render's code of what the client answers it, is noted as
 * ever. A call is handed texts, values and D1's own statements, none of the render's code.
 */

/** A D1 binding, as the client prepares and batches its statements. */
interface Calling {
  prepare(sql: string): unknown;
  batch(statements: unknown[]): Promise<readonly unknown[]>;
}

/** What the method `name` of `target`, a statement of D1's, answers of `args`. */
function called(target: unknown, name: PropertyKey, args: readonly unknown[]): unknown {
  const method = Reflect.get(target as Readonly<Record<PropertyKey, unknown>>, name);
  return Reflect.apply(method as (...given: unknown[]) => unknown, target, args);
}

/**
 * What the method `name` of `target`, a statement of D1's, answers of `args` at once, as the
 * client's own: a statement it makes (`bind`), which is no answer to await.
 */
export function calledOwn(target: unknown, name: PropertyKey, args: readonly unknown[]): unknown {
  return clientsOwn(() => called(target, name, args));
}

/**
 * What a run of `target`, a statement of D1's, by its method `name` (`all`, `raw`, `first`,
 * `run`) answers of `args`, awaited as the client's own, as a batch's is.
 */
export async function ranOwn(
  target: unknown,
  name: PropertyKey,
  args: readonly unknown[],
): Promise<unknown> {
  return clientsOwn(async () => {
    const answer: unknown = await called(target, name, args);
    return answer;
  });
}

/**
 * The statement `binding` prepares of `sql`, as the client's own: bound to `values`, where it is
 * given any to bind — none too.
 */
export function preparedOwn(binding: Calling, sql: string, values?: readonly unknown[]): unknown {
  const statement = clientsOwn(() => binding.prepare(sql));
  return values === undefined ? statement : calledOwn(statement, 'bind', values);
}

/** What `binding` answers of a batch of `statements`, as the client's own. */
export async function batchedOwn(
  binding: Calling,
  statements: unknown[],
): Promise<readonly unknown[]> {
  return clientsOwn(async () => {
    const answers = await binding.batch(statements);
    return answers;
  });
}
