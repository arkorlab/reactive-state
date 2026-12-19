import type { Table, TableRows } from './schema.ts';

/**
 * The tables a follow declares of an application's Drizzle schema (`followDrizzle`): each read
 * through the follow's store, by its name, its records none of the authority's — the tables
 * `database()` is given, as this module made them.
 */

/** A store's name, and a field's: a letter, then up to 63 letters, digits or `_`. */
const NAME = /^[A-Za-z]\w{0,63}$/u;

function fail(message: string): never {
  throw new TypeError(`followDrizzle(): ${message}`);
}

/**
 * A table of `fields` a follow declares, read through the store `store`, and, of a table of the
 * schema's, how a state binds one of its rows (`rows`). Frozen, as `database()` takes it as it is.
 */
export function followedTable<F extends Table['fields']>(
  fields: F,
  store: string,
  rows?: TableRows,
): Table<F> {
  // Text alone, as a caller in JavaScript, or through `any`, may give another value: `NAME` would
  // test the text it converts to, and take `null`, `true` or `['store']` for a name.
  if (typeof store !== 'string') {
    fail("a store's name is text: a letter, then letters, digits or _");
  }
  if (!NAME.test(store)) {
    fail(`\`${store}\` is not a store's name: a letter, then letters, digits or _`);
  }
  // A field's name is what a binding carries, and what a read's `where` names (`k_<column>`).
  for (const name of Object.keys(fields)) {
    if (name === 'id' || !NAME.test(name)) {
      fail(
        `\`${name}\` is not a field's name: a letter, then letters, digits or _, and never \`id\``,
      );
    }
  }
  return Object.freeze({
    external: store,
    fields: Object.freeze({ ...fields }),
    ...(rows !== undefined && { rows }),
  });
}
