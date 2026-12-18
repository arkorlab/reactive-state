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
    ['select count(*), lower(title) from tasks where id in (1, 2)', ['count', 'lower']],
    ['values (bump())', ['bump']],
    ['with r as (select bump()) select * from r', ['bump']],
    ['select a.b.c.fn ( 1 )', ['b', 'c', 'fn']],
    ['select 1', []],
    ['select name from tasks', []],
    ["select 'bump(' as note -- bump(\n, /* bump( */ 1", []],
    ['select $$ bump() $$', []],
    [String.raw`select U&"b\0075mp"()`, ['\0']],
    ['select U&"b!0075mp" UESCAPE \'!\'()', ['\0']],
    ['select u&"b!0075mp"  uescape  E\'!\'  (1), lower(a)', ['\0', 'lower']],
    ['select U&"b!0075mp" /* c */ UESCAPE \'!\' -- c\n()', ['\0']],
    [String.raw`select U&"b\0075mp" UESCAPE '!'`, []],
  ])('is read: `%s`', (statement, names) => {
    expect([...namesCalled(statement)].toSorted(byName)).toStrictEqual([...names].toSorted(byName));
  });

  it.each([
    ['a name of the longest PostgreSQL keeps', `select ${'a'.repeat(63)}()`, ['a'.repeat(63)]],
    ['a name of one byte more', `select ${'a'.repeat(64)}()`, ['\0']],
    ['a quoted name of one byte more', `select "${'a'.repeat(64)}"()`, ['\0']],
    ['a name of 21 letters of three bytes', `select ${'あ'.repeat(21)}()`, ['あ'.repeat(21)]],
    ['a name of 22 letters of three bytes', `select ${'あ'.repeat(22)}()`, ['\0']],
    ['a name of 16 letters of four bytes', `select "${'😀'.repeat(16)}"()`, ['\0']],
    ['a name of 15 letters of four bytes', `select "${'😀'.repeat(15)}"()`, ['😀'.repeat(15)]],
  ])('reads %s', (_what, statement, names) => {
    expect([...namesCalled(statement)]).toStrictEqual(names);
  });

  it('takes a name PostgreSQL cuts for any that the catalog holds, and for none where it holds none', async () => {
    const cut = `select ${'a'.repeat(70)}()`;
    const some = clientAt(() => answer('a'.repeat(63)));
    const none = clientAt(() => answer());

    await expect(knownOf(some.volatile, cut)).resolves.toBe(true);
    await expect(knownOf(none.volatile, cut)).resolves.toBe(false);
  });

  it.each([
    'select * from tasks where id in (1, 2) and title not in (select title from tasks)',
    'select * from tasks where id = any ($1) or id = some (array[1]) or id <> all ($2)',
    'select exists (select 1), not exists (select 2), array(select 1), row(1, 2), (1, 2) in ((1, 2))',
    'values (1, 2), (3, 4)',
    'select * from (select 1) as sub (a), lateral (select 2) as l',
    'select * from t where (a) is not null group by (y) having (count) > 1 order by (z)',
    'select coalesce(a, 1), nullif(a, b), greatest(a, 1), least(a, 1), cast(a as numeric(10, 2))',
    'select a::varchar(10), a::timestamptz(3), a::bit(2), interval (3), time (0), timestamp (6)',
    'select current_timestamp(3), localtime(0), substring(a from 1), trim(both from a)',
    'select * from t where a between (1) and (2) and d is distinct from (e)',
    '(select 1) union (select 2) except (select 3)',
    'select * from tasks as t (c)',
  ])('holds no call where it stands for syntax alone: `%s`', (statement) => {
    expect([...namesCalled(statement)]).toStrictEqual([]);
  });

  it.each([
    ['select * from tasks where id = 1 and bump()', ['bump']],
    ['select distinct bump() from t where not bump()', ['bump']],
    ['select case when bump() then 1 else lower(a) end from t', ['bump', 'lower']],
    [
      'with r as (select 1), s as materialized (select 2) select * from r join s on (r.a = s.a)',
      ['a'],
    ],
    ['select * from a join b using (id) left join c on (c.id = a.id)', ['id']],
    ['select * from a join b on bump(a.id)', ['bump', 'id']],
    ['select x in (bump(), 1), y = any (lower(z))', ['bump', 'lower']],
    ['select "in"(1), "values"(2), "As"(3)', ['in', 'values', 'As']],
    ['select s.in(1), s.values(2), s.exists(3), s.as(4)', ['in', 'values', 'exists', 'as']],
    [
      'select left(a, 1), right(a, 1), like(a), join(a), over(a), by(a), filter(a)',
      ['left', 'right', 'like', 'join', 'over', 'by', 'filter'],
    ],
    ['select * from f() as t (c)', ['f']],
    ['select distinct on (id) bump() from t', ['bump']],
    ['select distinct on (1, 2) bump(), lower(a) from t', ['bump', 'lower']],
    ['select 1 operator(pg_catalog.+) bump()', ['operator', 'bump']],
    ['select (a) bump(), (b) over(c) from t', ['bump', 'over']],
    ['select sum(x) over (w), bump() filter (where y)', ['sum', 'bump', 'over', 'filter']],
  ])('holds the call that stands beside syntax: `%s`', (statement, names) => {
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
  it('recognizes computed fields in both the cold and known catalogs', async () => {
    const { volatile } = clientAt(() => answer('display_label', 'ShortLabel'));
    const field = 'select p.display_label from products p';

    expect(volatile.calls(field)).toBe(true);
    await expect(knownOf(volatile, field)).resolves.toBe(true);
    expect(volatile.calls('select (p)."ShortLabel" from products p')).toBe(true);
    expect(volatile.calls('select p.title from products p')).toBe(false);
    expect(CALLS_ANY.calls(field)).toBe(true);
  });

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
    const order: string[] = [];
    const { move, volatile } = clientAt(() => {
      order.push('catalog');
      return answer('bump');
    });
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

    expect(order).toStrictEqual(['first', 'second', 'third', 'fourth', 'catalog']);
  });

  it('are told as writes where they name a function, and a read that names none is not', async () => {
    const { volatile } = clientAt(() => answer('display_label'));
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
      await knownOf(volatile, 'select display_label()');
      await Promise.resolve(send('sql', [['select t.display_label from tasks t']], () => 'label'));
      await Promise.resolve(send('sql', [['select t.title from tasks t']], () => 'title'));
    });

    expect(told).toStrictEqual([
      'select count(*) from tasks',
      'select t.display_label from tasks t',
    ]);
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
