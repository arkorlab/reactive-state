import { describe, expect, it, vi } from 'vitest';

import type { Plans } from '../src/sql/client-plans.ts';
import { volatileOf } from '../src/sql/volatility.ts';
import { databaseOf, SERVER_TIMEOUT_MS, SERVER_URL } from './support/postgres.ts';

/**
 * The volatile functions of the application's own, asked of a real server's catalog, which a PGlite
 * has not all of: an extension's functions are no application's, and nor are PostgreSQL's.
 */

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
        const { owner } = await databaseOf(DDL);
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

        expect(calls('select mine()')).toBe(true);
        expect(calls('select other.elsewhere()')).toBe(true);
        expect(calls('select calm(), fixed()')).toBe(false);
        expect(calls('call routine()')).toBe(false);
        expect(calls('select gen_random_uuid(), random(), nextval(1)')).toBe(false);
        expect(calls("select gen_salt('md5')")).toBe(false);
      },
      SERVER_TIMEOUT_MS,
    );
  },
);
