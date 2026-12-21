import { expect, onTestFinished, vi } from 'vitest';

import type { AuthorityEngine } from '../../src/authority/engine.ts';
import { listenedOf, type Notice } from '../../src/authority/personal-notices.ts';
import type { SqlDriver } from '../../src/authority/sql.ts';

/**
 * What a stream of a session's is told of its user's views (`listenedOf`), as a test listens for it
 * beside the streams, and the text a notice is said as on either host, spelled out field by field.
 */

/**
 * The event an asserted session's stream says as it opens, of a user told no notice yet, exactly:
 * a bare notice — no `rootKey`, no `digest` — of the counts none.
 */
export const OPENING_MARK = {
  data: {
    notice: { changed: 0, life: expect.any(String), revision: expect.any(Number), seq: 0 },
  },
  event: 'notice',
} as const;

/** What a listener of a session's heard, and how it stops. */
export interface Heard {
  /** Each notice told since it was registered, in order. */
  readonly notices: readonly Notice[];
  /** The bare notice a stream says as it opens: this life, the user's last count, the revision. */
  readonly opened: Notice;
  readonly stop: () => void;
}

/**
 * A listener of `session`'s, as a stream of it registers one, from now until it stops or the test
 * ends; a session that gets none — a demo session's, a visitor of none's — fails the test.
 */
export function heard(engine: AuthorityEngine, session: unknown): Heard {
  const notices: Notice[] = [];
  const listened = listenedOf(engine, session, (_bare, named) => {
    // A notice withheld from the stream (no `named`) is owed it, not heard.
    if (named !== undefined) notices.push(named());
  });
  if (listened === undefined) {
    throw new Error('No listener was registered for the session.');
  }
  onTestFinished(() => {
    listened.stop();
  });
  return {
    notices,
    opened: listened.opened,
    stop: () => {
      listened.stop();
    },
  };
}

/**
 * The text of `notice`'s event, as a stream says it: `life`, `seq`, `changed` and `revision`, and —
 * of a named notice — `rootKey` and `digest`, in that order.
 */
export function noticeSaid({ changed, digest = '', life, revision, rootKey, seq }: Notice): string {
  const named = rootKey === undefined ? '' : `,"rootKey":"${rootKey}","digest":"${digest}"`;
  return `event: notice\ndata: {"notice":{"life":"${life}","seq":${String(seq)},"changed":${String(changed)},"revision":${String(revision)}${named}}}\n\n`;
}

/**
 * `sql`, of which each statement — read or write — `failing` holds a pattern of is refused, as a
 * storage's fault refuses it, while the test keeps the pattern there.
 */
export function failingSql(sql: SqlDriver): {
  readonly driver: SqlDriver;
  readonly failing: RegExp[];
} {
  const failing: RegExp[] = [];
  const refused = (query: string): void => {
    if (failing.some((pattern) => pattern.test(query))) {
      throw new Error('The storage refused the statement.');
    }
  };
  const driver: SqlDriver = {
    all: (query, ...parameters) => {
      refused(query);
      return sql.all(query, ...parameters);
    },
    close: () => {
      sql.close();
    },
    get: (query, ...parameters) => {
      refused(query);
      return sql.get(query, ...parameters);
    },
    run: (query, ...parameters) => {
      refused(query);
      sql.run(query, ...parameters);
    },
    transaction: (body) => sql.transaction(body),
  };
  return { driver, failing };
}

/**
 * The errors no call caught from now until the test ends — what Node ends a process of by
 * default: each `uncaughtException` and `unhandledRejection`.
 */
export function uncaught(): readonly unknown[] {
  const caught: unknown[] = [];
  const caughtOne = (error: unknown): void => {
    caught.push(error);
  };
  process.on('uncaughtException', caughtOne);
  process.on('unhandledRejection', caughtOne);
  onTestFinished(() => {
    process.off('uncaughtException', caughtOne);
    process.off('unhandledRejection', caughtOne);
  });
  return caught;
}

/**
 * What the authority logs of a storage fault met while telling or paying a notice, as its report
 * logs one where no `onError` is given: each such line, from now until the test ends, kept out of
 * the test's output.
 */
export function noticeFaults(): () => readonly string[] {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {
    /* Read below. */
  });
  onTestFinished(() => {
    logged.mockRestore();
  });
  return () => {
    return logged.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith('A notice of a user'));
  };
}
