import { describe, expect, it } from 'vitest';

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
        const calls = async (statement: string) => volatile.calls(statement, true);

        await expect(calls('select mine()')).resolves.toBe(true);
        await expect(calls('select other.elsewhere()')).resolves.toBe(true);
        await expect(calls('select calm(), fixed()')).resolves.toBe(false);
        await expect(calls('call routine()')).resolves.toBe(false);
        await expect(calls('select gen_random_uuid(), random(), nextval(1)')).resolves.toBe(false);
        await expect(calls("select gen_salt('md5')")).resolves.toBe(false);
      },
      SERVER_TIMEOUT_MS,
    );
  },
);
