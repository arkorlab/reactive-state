import { type Evaluation, evaluate } from '../../src/server/context.ts';

/** A render's evaluation, and what it noted on its channel, in order. */
export interface NotingRender {
  readonly noted: readonly string[];
  readonly run: (body: () => Promise<unknown>) => Promise<unknown>;
}

/**
 * A render's evaluation, a session's or one every visitor shares, whose statements the framework's
 * client follows (`readTables`) — an event stream's where `streamed` says so — and what it notes on
 * its channel, in order: what the suites of the database client's own reads ask of a render
 * (`untracked-client-own.test.ts`, `untracked-d1-client-own.test.ts`).
 */
export function renderOf(of: 'session' | 'shared' = 'session', streamed = false): NotingRender {
  const noted: string[] = [];
  const note = (what: string): void => {
    noted.push(what);
  };
  const channel =
    of === 'session'
      ? { untracked: { readUntracked: note } }
      : { shared: { boundToRequest: note } };
  const evaluation = {
    ...channel,
    readTables: async (reads: () => Promise<unknown>) => {
      await reads();
    },
    streamed,
  } as unknown as Evaluation;
  return {
    noted,
    run: async (body: () => Promise<unknown>): Promise<unknown> => evaluate(evaluation, body),
  };
}

/** What a render of `body` notes on its channel. */
export async function notedOf(
  body: () => Promise<unknown>,
  of: 'session' | 'shared' = 'session',
  streamed = false,
): Promise<readonly string[]> {
  const render = renderOf(of, streamed);
  await render.run(body);
  return render.noted;
}
