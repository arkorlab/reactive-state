import { describe, expect, it, vi } from 'vitest';

import { type Evaluation, evaluate } from '../src/server/context.ts';
import type { Plans } from '../src/sql/client-plans.ts';
import { sendingTo, TransactionWrites } from '../src/sql/client-writes.ts';
import { CALLS_ANY, namesCalled, volatileOf } from '../src/sql/volatility.ts';

/**
 * What a statement says of the volatile functions of the application's own it calls: the names a
 * text calls, and the set of those the catalog holds, asked once for a generation of the schema.
 */

/** The order the names of a text are compared in. */
function byName(first: string, second: string): number {
  return first.localeCompare(second);
}

describe('the names a text calls', () => {
  it.each([
    ['select bump()', ['bump']],
    ['select public.bump(1)', ['bump']],
    ['select "Bump"()', ['Bump']],
    ['select count(*), lower(title) from tasks where id in (1, 2)', ['count', 'lower', 'in']],
    ['values (bump())', ['values', 'bump']],
    ['with r as (select bump()) select * from r', ['as', 'bump']],
    ['select a.b.c.fn ( 1 )', ['fn']],
    ['select 1', []],
    ['select name from tasks', []],
    ["select 'bump(' as note -- bump(\n, /* bump( */ 1", []],
    ['select $$ bump() $$', []],
    [String.raw`select U&"b\0075mp"()`, ['\0']],
  ])('is read: `%s`', (statement, names) => {
    expect([...namesCalled(statement)].toSorted(byName)).toStrictEqual([...names].toSorted(byName));
  });
});

/** The catalog's answer of `names`, as a `pg` or a PGlite connection gives it. */
function answer(...names: string[]) {
  return { rows: names.map((name) => ({ name })) };
}

/** The clients of one `plans` that stand at `generation`, whose connection answers `answered`. */
function clientAt(answered: () => unknown) {
  const state = { generation: 0 };
  const plans = { generation: () => state.generation } as unknown as Plans;
  const query = vi.fn(() => Promise.resolve(answered()));
  return {
    move: () => (state.generation += 1),
    plans,
    query,
    volatile: volatileOf(plans, { query }),
  };
}

/** What the set says of `statement` once it is known: the answer of the first that is not a guess. */
async function knownOf(volatile: { calls: (sql: string) => boolean }, statement: string) {
  // `count` is no function the catalog holds: it says `false` once the set is known, and `true` before.
  await vi.waitFor(() => {
    expect(volatile.calls('select count(*) from tasks')).toBe(false);
  });
  return volatile.calls(statement);
}

describe('the set of volatile functions', () => {
  it('is asked of the catalog once, whatever statements are sent before it is known', async () => {
    const { query, volatile } = clientAt(() => answer('bump'));

    const before = [
      volatile.calls('select bump()'),
      volatile.calls('select count(*) from tasks'),
      volatile.calls('select 1'),
    ];

    expect(before).toStrictEqual([true, true, false]);
    await expect(knownOf(volatile, 'select bump()')).resolves.toBe(true);
    expect(volatile.calls('select count(*) from tasks')).toBe(false);
    expect(volatile.calls('select 1')).toBe(false);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('is asked of no statement that calls nothing, before it is known', () => {
    const { query, volatile } = clientAt(() => answer('bump'));

    expect(volatile.calls('select 1')).toBe(false);
    expect(volatile.calls('select name from tasks')).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it('is asked again as the generation of the schema moves, and a statement is taken for one that writes meanwhile', async () => {
    let held = answer('bump');
    const { move, query, volatile } = clientAt(() => held);

    await expect(knownOf(volatile, 'select later()')).resolves.toBe(false);

    held = answer('bump', 'later');
    move();

    expect(volatile.calls('select later()')).toBe(true);
    expect(volatile.calls('select count(*) from tasks')).toBe(true);
    await expect(knownOf(volatile, 'select later()')).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('is of the generation it was asked for: a lookup begun before a move holds the names of the one before', async () => {
    const held = Promise.withResolvers<unknown>();
    const answers = [() => held.promise, () => answer('bump', 'later')];
    const { move, query, volatile } = clientAt(() => answers.shift()?.());

    volatile.calls('select count(*) from tasks');
    move();
    held.resolve(answer('bump'));

    // The lookup that ended is of the generation before, so each statement of this one is a guess
    // until it is asked again; a function the migration made is in the second.
    expect(volatile.calls('select later()')).toBe(true);
    await expect(knownOf(volatile, 'select later()')).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a failure', () => Promise.reject(new Error('The catalog was not answered.'))],
    ['an answer of no rows', () => ({})],
    ['a row of no name', () => ({ rows: [{ n: 1 }] })],
  ])(
    'is taken for one that holds every name where the catalog gave %s, and asked again',
    async (_what, given) => {
      const { query, volatile } = clientAt(given);

      expect(volatile.calls('select count(*) from tasks')).toBe(true);

      await vi.waitFor(() => {
        expect(query).toHaveBeenCalledTimes(1);
      });
      await vi.waitFor(() => {
        expect(volatile.calls('select count(*) from tasks')).toBe(true);
        expect(query.mock.calls.length).toBeGreaterThanOrEqual(2);
      });
    },
  );

  it('answers a statement that names a function by Unicode escapes as one that may write, where any is', async () => {
    const some = clientAt(() => answer('bump'));
    const none = clientAt(() => answer());
    const escaped = String.raw`select U&"b\0075mp"()`;

    await expect(knownOf(some.volatile, escaped)).resolves.toBe(true);
    await expect(knownOf(none.volatile, escaped)).resolves.toBe(false);
  });
});

describe('a statement that is no operation’s', () => {
  it('asks nothing of the functions, and is sent as it is', () => {
    const calls = vi.fn(() => true);
    const run = vi.fn(() => 'answered');

    const answered = sendingTo({ calls })('query', ['select bump()'], run);

    expect(answered).toBe('answered');
    expect(calls).not.toHaveBeenCalled();
  });
});

/** An operation that is told its statements as they go: what its code runs `within` is its own. */
function operation() {
  const evaluation = { externalWrite: () => ended } as unknown as Evaluation;
  return {
    within: async <T>(body: () => Promise<T>): Promise<T> => evaluate(evaluation, body),
  };
}

/** What a statement's end is told: nothing is kept of it. */
function ended(): void {
  // The rows ask the order the statements went in, not how they ended.
}

/** A statement that notes its label as it goes. */
function noting(order: string[]) {
  return (label: string) => {
    return (): string => {
      order.push(label);
      return label;
    };
  };
}

describe('the statements of an operation, before the functions are known', () => {
  it('are sent as they are called, in the order they were called in, none held for the set', async () => {
    const { move, volatile } = clientAt(() => answer('bump'));
    const order: string[] = [];
    const run = noting(order);
    const send = sendingTo(volatile);
    const { within } = operation();

    await within(async () => {
      const sent = [
        send('query', ['select count(*) from tasks'], run('first')),
        send('query', ["select set_config('app.mode', 'on', false)"], run('second')),
        send('query', ['insert into tasks values (1)'], run('third')),
      ];
      move();
      sent.push(send('query', ['show app.mode'], run('fourth')));
      await Promise.resolve();

      // Each answered at once, as `run` answers: none was held for a lookup.
      expect(sent).toStrictEqual(['first', 'second', 'third', 'fourth']);
    });

    expect(order).toStrictEqual(['first', 'second', 'third', 'fourth']);
  });

  it('are told as writes where they name a function, and a read that names none is not', async () => {
    const { volatile } = clientAt(() => answer('bump'));
    const told: string[] = [];
    const evaluation = {
      externalWrite: (sql: string) => {
        told.push(sql);
        return ended;
      },
    } as unknown as Evaluation;
    const send = sendingTo(volatile);

    await evaluate(evaluation, async () => {
      await Promise.resolve(send('query', ['select count(*) from tasks'], () => 'counted'));
      await Promise.resolve(send('query', ['select name from tasks'], () => 'read'));
    });

    expect(told).toStrictEqual(['select count(*) from tasks']);
  });
});

describe('the statements of a transaction, or of a connection checked out', () => {
  it('take every function they name for one that may write, and ask the catalog of nothing', async () => {
    const { query } = clientAt(() => answer());
    const told: string[] = [];
    const evaluation = {
      externalWrite: (sql: string) => {
        told.push(sql);
        return ended;
      },
    } as unknown as Evaluation;
    const send = sendingTo(CALLS_ANY);

    await evaluate(evaluation, async () => {
      await Promise.resolve(send('query', ['select count(*) from tasks'], () => 'counted'));
      await Promise.resolve(send('query', ['select name from tasks'], () => 'read'));
      await Promise.resolve(
        send('query', ['select made()'], () => 'made', new TransactionWrites()),
      );
    });

    expect(told).toStrictEqual(['select count(*) from tasks', 'select made()']);
    expect(query).not.toHaveBeenCalled();
    expect(CALLS_ANY.calls('select made()')).toBe(true);
    expect(CALLS_ANY.calls('select 1')).toBe(false);
  });
});
