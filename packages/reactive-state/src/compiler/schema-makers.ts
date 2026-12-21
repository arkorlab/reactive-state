import {
  type Expression,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';

/**
 * Which calls make a schema's object of what a name holds, as two readings ask of a name that holds
 * what a builder of Drizzle's made: what a module holds (`drizzle-built.ts`) and what a module runs
 * as it loads (`closed-at-load-values.ts`). A call of the name itself, `createTable('projects', { … })`
 * of `const createTable = sqliteTableCreator(…)`, or of one member of it by a method that makes a
 * schema's objects, `app.table('audit', { … })` of `const app = pgSchema('app')`. None of a member
 * of a member, `todos.status.enumValues.map(…)`, nor of another method, `COUNTED.toQuery(…)`,
 * `TODOS_NAME.split('_')`: each may answer an object or a list that is the module's own to write.
 */

/**
 * The methods of a schema a builder made that make the schema's objects (`drizzle-orm` 0.45.4:
 * `PgSchema`'s `table`, `view`, `materializedView`, `enum` and `sequence`; `MySqlSchema`'s and
 * `SingleStoreSchema`'s are among them, and SQLite has no schema). Any other method of what a
 * builder made may answer what is none — `toQuery` of a fragment, a plain object of the query's
 * text and its parameters; `getSQL` of a schema, a fragment made anew — and a method of the
 * language's, a list or text of its own.
 */
const SCHEMA_MAKERS: ReadonlySet<string> = new Set([
  'enum',
  'materializedView',
  'sequence',
  'table',
  'view',
]);

/**
 * The name `made`, a call, is made by, where it calls what a name holds: the name it calls, or the
 * name it calls one member of, by a method that makes a schema's objects (`SCHEMA_MAKERS`) —
 * `createTable` of `createTable('projects', { … })`, `app` of `app.table('audit', { … })`.
 */
export function makerOf(made: Expression): Identifier | undefined {
  if (!isCallExpression(made)) {
    return undefined;
  }
  const callee = unwrapped(made.expression);
  if (isIdentifier(callee)) {
    return callee;
  }
  if (!isPropertyAccessExpression(callee) || !SCHEMA_MAKERS.has(callee.name.text)) {
    return undefined;
  }
  const of = unwrapped(callee.expression);
  return isIdentifier(of) ? of : undefined;
}
