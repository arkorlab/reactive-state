import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { onTestFinished } from 'vitest';

import { type LocalD1, localD1 } from '../../src/sql/sqlite/local-d1.ts';
import { ddlOf } from './todo-app/ddl.ts';

/**
 * A test's own tables in D1, beside the test application's: a database of memory alone
 * (`localD1(':memory:')`), made of the tables' statements (`ddlOf`), then of `rows`, then of the
 * follow's log and triggers, last, so that the rows are no change the log tells — let go of as the
 * test ends. The test connects its follow to it (`follow.client`), and opens its engine of the
 * follow's database (`followedDb(follow)`), as the test application's `fresh()` and `opened()` do.
 */
export async function ownD1(
  follow: { readonly captureSql: () => readonly string[] },
  tables: readonly SQLiteTable[],
  rows: readonly string[] = [],
): Promise<LocalD1> {
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [...ddlOf(tables), ...rows, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  return binding;
}
