/**
 * What a plan of a D1 statement reads of the database's schema (`sqlite_schema`), beside its
 * `EXPLAIN` (`client.ts`): every table and index by its root page to identify bytecode reads,
 * view and virtual table names from `main` and `temp`, and DDL for the main tables the statement
 * names to identify their collation and kind.
 */

/** An SQL text literal, its quotes doubled. */
function literal(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

/**
 * Main catalog rows identify b-tree reads. Temporary views and virtual tables help identify
 * virtual cursors, and their rows carry neither b-tree roots nor DDL.
 */
export function planSchemaSql(named: readonly string[]): string {
  const text =
    named.length === 0
      ? 'NULL'
      : `CASE WHEN type = 'table' AND name COLLATE NOCASE IN (${named.map((name) => literal(name)).join(', ')}) THEN sql END`;
  return `SELECT 'main' AS home, type, name, tbl_name, rootpage, ${text} AS sql FROM main.sqlite_schema WHERE type IN ('table', 'index', 'view')
UNION ALL SELECT 'temp' AS home, type, name, tbl_name, rootpage, NULL AS sql FROM temp.sqlite_schema
WHERE type = 'view' OR (type = 'table' AND coalesce(rootpage, 0) = 0)`;
}
