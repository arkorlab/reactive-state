/**
 * What a plan of a D1 statement reads of the database's schema (`sqlite_schema`), beside its
 * `EXPLAIN` (`client.ts`): every table and index by its root page to identify bytecode reads,
 * view names to identify sources that may open a virtual table, and DDL for the tables the
 * statement names to identify their collation and kind.
 */

/** An SQL text literal, its quotes doubled. */
function literal(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

/**
 * The plan's schema rows carry metadata for tables, indexes and views. Only the tables the
 * statement names include their DDL, using SQLite's ASCII case comparison.
 */
export function planSchemaSql(named: readonly string[]): string {
  const text =
    named.length === 0
      ? 'NULL'
      : `CASE WHEN type = 'table' AND name COLLATE NOCASE IN (${named.map((name) => literal(name)).join(', ')}) THEN sql END`;
  return `SELECT type, name, tbl_name, rootpage, ${text} AS sql FROM sqlite_schema WHERE type IN ('table', 'index', 'view')`;
}
