import type { Value } from '../program.ts';

/**
 * The one predicate every record is held to: what a render read of a table (`readTablesIn`), held
 * to what a commit or a store's log changed of it. Records are compared here, never in SQL: a
 * Durable Object's SQLite and Node's answer the same, whatever either makes of JSON.
 */

/** A record's fields, as the authority reads them against the declaration: every field there. */
export type KeptValues = Readonly<Record<string, Value>>;

/** What a record holds of a field a query names: `false` of one it holds none of. */
export function comparableOf(values: KeptValues, field: string): Value {
  return values[field] ?? false;
}

/** What a query asks of a record: each field — `id` among them — equal to its value. */
export type Where = Readonly<Record<string, Value>>;

/** Whether the record — `id`, holding `values` — is one `where` names. */
export function matches(where: Where, id: string, values: KeptValues): boolean {
  return Object.entries(where).every(
    ([name, value]) => (name === 'id' ? id : comparableOf(values, name)) === value,
  );
}
