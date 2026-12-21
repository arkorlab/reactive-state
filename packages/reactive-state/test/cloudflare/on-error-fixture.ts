import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { hostDatabase, hostOf } from '../../src/authority/database-host.ts';
import { reactiveDb } from '../../src/cloudflare/db.ts';
import { authorityObject } from '../../src/cloudflare/object.ts';
import { type ComponentProgram, PROTOCOL_VERSION } from '../../src/program.ts';
import { db } from '../support/todo-app/db.ts';

/** A component whose render throws, so that the object's `onError` is told of it. */
export const failingProgram: ComponentProgram = {
  buildId: 'b_reporting',
  component: 'components/failing',
  evaluate: () => {
    throw new Error('the render failed');
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** Where the hook notes what it was given: the Worker's D1, which the test reads. */
export const REPORT_TABLE = 'on_error_reports';

/**
 * An object whose hook writes the kind of the event and a variable of its env to D1: of the test
 * application's database, of which its one render reads nothing.
 */
export const ReportingAuthority = authorityObject(
  {
    buildId: failingProgram.buildId,
    database: db,
    programs: [failingProgram],
    sessions: 'asserted',
  },
  {
    onError: async (_error, event, bindings) => {
      const d1 = bindings['REACTIVE_D1'] as D1Database;
      await d1
        .prepare(`INSERT INTO ${REPORT_TABLE} (kind, site) VALUES (?, ?)`)
        .bind(event.kind, String(bindings.REACTIVE_SITE_URL))
        .run();
    },
  },
);

/** The table of an application whose object prunes a log it cannot (`PruneReportingAuthority`). */
const pruneTasks = sqliteTable('prune_tasks', {
  id: text().primaryKey(),
  title: text().notNull(),
});
/** The application's migration of its table, which the object reads and does not run. */
export const PRUNE_MIGRATION =
  'CREATE TABLE prune_tasks (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)';
/** What the prune that fails says. */
export const PRUNE_FAULT = 'the prune was refused';
/** Where the hook notes the kind of what it was told and what it said: the Worker's D1. */
export const PRUNE_REPORT_TABLE = 'prune_reports';

/** A database of `pruneTasks` hosted as its own host but for `prune`, which fails. */
async function prunedOf(): Promise<Awaited<ReturnType<typeof reactiveDb>>['db']> {
  const { db: pruned } = await reactiveDb({ pruneTasks });
  const host = hostOf(pruned);
  if (host === undefined) throw new Error('The database brings no host.');
  hostDatabase(pruned, { ...host, prune: () => Promise.reject(new Error(PRUNE_FAULT)) });
  return pruned;
}

const prunedDatabase = await prunedOf();

/** An object whose database fails each prune of its log, and whose hook notes what it is told. */
export const PruneReportingAuthority = authorityObject(
  {
    buildId: failingProgram.buildId,
    database: prunedDatabase,
    programs: [failingProgram],
    sessions: 'asserted',
  },
  {
    onError: async (error, event, bindings) => {
      const d1 = bindings['REACTIVE_D1'] as D1Database;
      await d1
        .prepare(`INSERT INTO ${PRUNE_REPORT_TABLE} (kind, message) VALUES (?, ?)`)
        .bind(event.kind, error instanceof Error ? error.message : String(error))
        .run();
    },
  },
);
