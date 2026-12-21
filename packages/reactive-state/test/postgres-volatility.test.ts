import { describe, expect, it, vi } from 'vitest';

import type { Plans } from '../src/sql/client-plans.ts';
import { NO_CALL, volatileOf } from '../src/sql/volatility.ts';
import { databaseOf, SERVER_TIMEOUT_MS, SERVER_URL } from './support/postgres.ts';

/**
 * The volatile functions of the application's own, asked of a real server's catalog, which a PGlite
 * has not all of: an extension's functions are no application's, and nor are PostgreSQL's.
 */

const WORDS_DDL = `
  CREATE FUNCTION "in"() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
  CREATE FUNCTION "values"(int) RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
  CREATE FUNCTION "join"() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
  CREATE FUNCTION "over"() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
  CREATE FUNCTION "by"() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
`;

const DDL = `
  CREATE FUNCTION mine() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
  CREATE FUNCTION calm() RETURNS int LANGUAGE sql STABLE AS $$ SELECT 1 $$;
  CREATE FUNCTION fixed() RETURNS int LANGUAGE sql IMMUTABLE AS $$ SELECT 1 $$;
  CREATE PROCEDURE routine() LANGUAGE sql AS $$ SELECT 1 $$;
  CREATE SCHEMA other;
  CREATE FUNCTION other.elsewhere() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
`;

describe.skipIf(SERVER_URL === undefined)(
  'the functions of the application’s own on a server',
  () => {
    it(
      'are those that are volatile, of no schema of PostgreSQL’s and no extension’s',
      async () => {
        const { owner } = await databaseOf(`${DDL}
          CREATE TYPE product_label AS (title text);
          CREATE FUNCTION display_label(product_label) RETURNS text LANGUAGE sql VOLATILE
            AS $$ SELECT upper($1.title) $$;
        `);
        // An extension's functions are volatile and not the application's, where the server has it.
        try {
          await owner.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
        } catch {
          // A server without it has no function of an extension to leave out.
        }
        const plans = { generation: () => 0 } as unknown as Plans;
        const volatile = volatileOf(plans, owner);
        // Asked beside the first statement, which is taken for one that may write until it is known.
        await vi.waitFor(
          () => {
            expect(volatile.calls('select calm()')).toBe(false);
          },
          { interval: 50, timeout: SERVER_TIMEOUT_MS },
        );
        const calls = (statement: string) => volatile.calls(statement);
        const field = "select (row('book')::product_label).display_label as label";

        expect(calls('select mine()')).toBe(true);
        expect(calls('select other.elsewhere()')).toBe(true);
        await expect(owner.query(field)).resolves.toMatchObject({ rows: [{ label: 'BOOK' }] });
        expect(calls(field)).toBe(true);
        expect(calls('select calm(), fixed()')).toBe(false);
        expect(calls('call routine()')).toBe(false);
        expect(calls('select gen_random_uuid(), random(), nextval(1)')).toBe(false);
        expect(calls("select gen_salt('md5')")).toBe(false);
      },
      SERVER_TIMEOUT_MS,
    );

    it(
      'checks the support functions of aggregates named by a statement',
      async () => {
        const { owner } = await databaseOf(`
          CREATE FUNCTION add_terms(int, int) RETURNS int LANGUAGE sql VOLATILE
            AS $$ SELECT $1 + $2 $$;
          CREATE FUNCTION read_total(int) RETURNS int LANGUAGE sql VOLATILE
            AS $$ SELECT $1 $$;
          CREATE AGGREGATE sum_terms(int) (SFUNC = add_terms, STYPE = int, INITCOND = '0');
          CREATE AGGREGATE final_total(int) (
            SFUNC = pg_catalog.int4pl, STYPE = int, INITCOND = '0', FINALFUNC = read_total
          );
          CREATE AGGREGATE plain_total(int) (SFUNC = pg_catalog.int4pl, STYPE = int, INITCOND = '0');
        `);
        const plans = { generation: () => 0 } as unknown as Plans;
        const volatile = volatileOf(plans, owner);
        await vi.waitFor(() => {
          expect(volatile.calls('select count(*)')).toBe(false);
        });

        expect(volatile.calls('select sum_terms(2)')).toBe(true);
        expect(volatile.calls('select public.final_total(2)')).toBe(true);
        expect(volatile.calls('select plain_total(2), sum(2)')).toBe(false);
        await expect(
          owner.query('select sum_terms(v) AS total from (values (2), (3)) t(v)'),
        ).resolves.toMatchObject({ rows: [{ total: 5 }] });
      },
      SERVER_TIMEOUT_MS,
    );

    it(
      'are named by no word of the syntax that the server reads as one: those are the words left out',
      async () => {
        const { owner } = await databaseOf(DDL);

        const { rows } = await owner.query<{ readonly word: string }>(
          "SELECT word FROM pg_get_keywords() WHERE catcode IN ('R', 'C')",
        );

        const held = new Set(rows.map((row) => row.word));

        expect([...NO_CALL].filter((word) => !held.has(word))).toStrictEqual([]);
      },
      SERVER_TIMEOUT_MS,
    );

    it(
      'are seen by the name the server keeps, which it cuts to 63 bytes of the one a text spells',
      async () => {
        const long = `${'f'.repeat(40)}_${'x'.repeat(40)}`;
        const wide = 'あ'.repeat(30);
        const { owner } = await databaseOf(`
          CREATE FUNCTION ${long}() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
          CREATE FUNCTION "${wide}"() RETURNS int LANGUAGE sql VOLATILE AS $$ SELECT 1 $$;
          CREATE FUNCTION calm() RETURNS int LANGUAGE sql STABLE AS $$ SELECT 1 $$;
        `);
        const plans = { generation: () => 0 } as unknown as Plans;
        const volatile = volatileOf(plans, owner);
        await vi.waitFor(
          () => {
            expect(volatile.calls('select calm()')).toBe(false);
          },
          { interval: 50, timeout: SERVER_TIMEOUT_MS },
        );

        expect(volatile.calls(`select ${long}()`)).toBe(true);
        expect(volatile.calls(`select "${wide}"()`)).toBe(true);
        expect(volatile.calls('select calm()')).toBe(false);
      },
      SERVER_TIMEOUT_MS,
    );

    it(
      'are called by no word after `AS` or `::`, which the grammar reads as an alias or a type',
      async () => {
        const { owner } = await databaseOf(DDL);
        const plans = { generation: () => 0 } as unknown as Plans;
        const volatile = volatileOf(plans, owner);
        await vi.waitFor(
          () => {
            expect(volatile.calls('select calm()')).toBe(false);
          },
          { interval: 50, timeout: SERVER_TIMEOUT_MS },
        );

        await expect(owner.query('select 1 as mine(1)')).rejects.toMatchObject({ code: '42601' });
        await expect(owner.query('select 1::mine(1)')).rejects.toMatchObject({ code: '42704' });
        expect(volatile.calls('select 1 as mine(1)')).toBe(false);
        expect(volatile.calls('select 1::mine(1)')).toBe(false);
      },
      SERVER_TIMEOUT_MS,
    );

    it(
      'are called by a word after a `)`, which the server runs: `DISTINCT ON (…)`, `OPERATOR(…)`',
      async () => {
        const { owner } = await databaseOf(DDL);
        const plans = { generation: () => 0 } as unknown as Plans;
        const volatile = volatileOf(plans, owner);
        await vi.waitFor(
          () => {
            expect(volatile.calls('select calm()')).toBe(false);
          },
          { interval: 50, timeout: SERVER_TIMEOUT_MS },
        );

        await expect(owner.query('select distinct on (1) mine()')).resolves.toBeDefined();
        await expect(owner.query('select 1 operator(pg_catalog.+) mine()')).resolves.toBeDefined();
        expect(volatile.calls('select distinct on (1) mine()')).toBe(true);
        expect(volatile.calls('select 1 operator(pg_catalog.+) mine()')).toBe(true);
      },
      SERVER_TIMEOUT_MS,
    );

    it(
      'are called by a name of Unicode escapes that has an UESCAPE clause, which the server runs',
      async () => {
        const { owner } = await databaseOf(DDL);
        const plans = { generation: () => 0 } as unknown as Plans;
        const volatile = volatileOf(plans, owner);
        await vi.waitFor(
          () => {
            expect(volatile.calls('select calm()')).toBe(false);
          },
          { interval: 50, timeout: SERVER_TIMEOUT_MS },
        );
        const call = 'select U&"m!0069ne" UESCAPE \'!\'()';

        await expect(owner.query(call)).resolves.toBeDefined();
        expect(volatile.calls(call)).toBe(true);
        expect(volatile.calls('select U&"c!0061lm" UESCAPE \'!\'()')).toBe(true);
      },
      SERVER_TIMEOUT_MS,
    );

    it(
      'are seen where a word of the syntax names one: quoted, or qualified, or no word the server reserves',
      async () => {
        const { owner } = await databaseOf(WORDS_DDL);
        const plans = { generation: () => 0 } as unknown as Plans;
        const volatile = volatileOf(plans, owner);
        await vi.waitFor(
          () => {
            expect(volatile.calls('select calm()')).toBe(false);
          },
          { interval: 50, timeout: SERVER_TIMEOUT_MS },
        );

        expect(volatile.calls('select "in"()')).toBe(true);
        expect(volatile.calls('select public.values(1)')).toBe(true);
        expect(volatile.calls('select public."in"()')).toBe(true);
        expect(volatile.calls('select join(), over(), by()')).toBe(true);
        expect(volatile.calls('select * from t where id in (1) and "join"() > 0')).toBe(true);
        expect(volatile.calls('select * from t where id in (1, 2) and (a) is not null')).toBe(
          false,
        );
      },
      SERVER_TIMEOUT_MS,
    );
  },
);
