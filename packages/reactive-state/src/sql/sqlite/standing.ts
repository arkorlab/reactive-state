import { changeLogSql } from '../../cloudflare/d1-log.ts';
import { sqliteTriggerNamesOf } from './capture.ts';
import type { D1Binding } from './client.ts';
import { type FollowedInstall, untriggeredOf } from './installed.ts';

/**
 * Whether a database holds the change log as `captureSql()` makes it, which a host asks before it
 * makes the log as it starts (`d1-host.ts`), by one batch of two statements: the schema's triggers
 * with the log's own tables and index, and the log's epoch. The log stands where the database
 * holds each of the log's own objects of the text `changeLogSql()` makes it of, and an epoch; each
 * followed table's triggers as the store holds the database to them (`untriggeredOf`: of the text
 * `captureSql()` writes, on the table, and fired before every trigger of the application's on it),
 * so that a start which leaves the log as it is leaves none the store would find others; and no
 * trigger `captureSql()` drops of a followed table and makes not again, of the keys a table has
 * no more. A host then runs none of `captureSql()`'s statements: the triggers stay the rows of
 * `sqlite_schema` they were, which the schema's digest is of, and no entry of a table is logged,
 * so an authority that starts again reads on from the place it kept (`log-places.ts`).
 *
 * Of anything else it does not stand, and the host makes it as ever: one of these missing or of
 * other text, or a read that failed, as of a database of no log. In doubt, a host writes — one
 * round of evaluations — where a log taken for whole that is not would lose changes. What
 * `captureSql()` makes nothing of is not held to it: the triggers of a table the schema holds no
 * more, which it leaves as they are, and the entries it appends, which a prune lets go of.
 */

const META = '_rs_meta';
/** What `sqlite_schema` leaves out of the text it keeps of an object made unless it stood. */
const UNLESS_MADE = ' IF NOT EXISTS';
/** The log's epoch, where it holds one. */
const EPOCH_SQL = `SELECT value FROM ${META} WHERE key = 'epoch'`;
/** An ASCII capital: SQLite's names are compared in ASCII's case alone. */
const CAPITAL = /[A-Z]/gu;

/** A row a statement answered. */
type Row = Readonly<Record<string, unknown>>;

/** A statement of D1's, as it is bound to its values. */
interface Bindable {
  readonly bind: (...values: unknown[]) => unknown;
}

/** The rows of a batch's result. */
function rowsOf(result: unknown): readonly Row[] {
  const rows: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'results') : undefined;
  return Array.isArray(rows) ? (rows as Row[]) : [];
}

/**
 * The text `sqlite_schema` keeps of each of the log's own tables and its index, as
 * `changeLogSql()` makes them: the statement's, from its name on, of no `IF NOT EXISTS`.
 */
function ownObjects(): readonly string[] {
  return changeLogSql()
    .filter((statement) => statement.startsWith('CREATE '))
    .map((statement) => statement.replace(UNLESS_MADE, ''));
}

/**
 * The schema's triggers — the log's, and the application's, whose order among them the store
 * reads — and each of its rows of one of `count` texts, which the statement is bound to: no row
 * of the application's tables, its indexes or its views.
 */
function schemaSql(count: number): string {
  const texts = Array.from({ length: count }, () => '?').join(', ');
  return `SELECT rowid, type, name, tbl_name, sql FROM sqlite_schema WHERE type = 'trigger' OR sql IN (${texts})`;
}

/**
 * Whether `schema` holds a trigger `captureSql()` drops of a followed table and makes not again:
 * one of the table's keys of before, which logs rows met on them.
 */
function staleIn(schema: readonly Row[], followed: FollowedInstall): boolean {
  const dropped = new Set<string>();
  for (const [declared, made] of followed.triggers) {
    for (const name of sqliteTriggerNamesOf(declared)) {
      if (!made.has(name)) dropped.add(name);
    }
  }
  return schema.some((row) => {
    const name = String(row['name']).replaceAll(CAPITAL, (capital) => capital.toLowerCase());
    return row['type'] === 'trigger' && dropped.has(name);
  });
}

/**
 * Whether the database `binding` reads holds the log of the tables `followed` names as
 * `captureSql()` makes it, read once: not where the read fails, whatever it failed of.
 */
export async function logStands(binding: D1Binding, followed: FollowedInstall): Promise<boolean> {
  const own = ownObjects();
  let read: readonly unknown[];
  try {
    const schema = (binding.prepare(schemaSql(own.length)) as Bindable).bind(...own);
    read = await binding.batch([schema, binding.prepare(EPOCH_SQL)]);
  } catch {
    // A database of no log, or one that answers not: the batch of `captureSql()` tells which.
    return false;
  }
  const schema = rowsOf(read[0]);
  const held = new Set(schema.map((row) => row['sql']));
  const epoch = rowsOf(read[1])[0]?.['value'];
  return (
    own.every((text) => held.has(text)) &&
    typeof epoch === 'string' &&
    epoch !== '' &&
    untriggeredOf(schema, followed).size === 0 &&
    !staleIn(schema, followed)
  );
}
