import {
  type Expression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isFunctionExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { reachesBuilder } from './drizzle-values.ts';
import { useOf } from './uses.ts';

/**
 * Which functions of a module's run on a write alone, never as a page renders, as the check of
 * what a route's code reads that nothing tracks is told (`reach.ts`): one written in place as what
 * a column builder of Drizzle's is handed by `$defaultFn`, `$default`, `$onUpdate` or `$onUpdateFn`
 * — `text().primaryKey().$defaultFn(() => crypto.randomUUID())`. The builder keeps it, and
 * `drizzle-orm` 0.45.4 calls it as it builds an insert or an update of the table
 * (`buildInsertQuery`, `buildUpdateSet` of each dialect's `dialect.js`), which a render, writing
 * nothing, does not run. What the function writes outside its own locals is a write between calls
 * still, which the rule of what a module keeps reads (`closed-kept.ts`). A method of that name of
 * anything else — a class or an object of the application's — is read as any code is. Read them
 * again whenever the dependency is upgraded.
 */

/** The methods of a column builder that keep the function they are handed for a write. */
const ON_WRITE: ReadonlySet<string> = new Set([
  '$default',
  '$defaultFn',
  '$onUpdate',
  '$onUpdateFn',
]);

/**
 * Drizzle's builders that make columns (`builders.ts`), whose `text()`, `integer()` and their kin
 * answer a column builder: not the root, `drizzle-orm`, which makes none.
 */
const COLUMNS: ReadonlySet<string> = new Set(['drizzle-orm/pg-core', 'drizzle-orm/sqlite-core']);

/** The method `callee` is, by its name or by text in brackets, and what it is of; none of another callee. */
function methodOf(
  callee: Expression,
): { readonly name: string; readonly of: Expression } | undefined {
  if (isPropertyAccessExpression(callee)) {
    return { name: callee.name.text, of: callee.expression };
  }
  if (!isElementAccessExpression(callee)) {
    return undefined;
  }
  const name = literalName(callee);
  return name === undefined ? undefined : { name, of: callee.expression };
}

/**
 * Whether `node` is a function written in place, past casts too, as the first value a call hands a
 * method of a column builder's that keeps it for a write (`ON_WRITE`), of a builder that makes
 * columns (`COLUMNS`), through the constants that hold one: `TOKEN.$defaultFn(() => …)` of
 * `const TOKEN = text().notNull()`.
 */
export function runsOnWrite(node: Node): boolean {
  if (!isArrowFunction(node) && !isFunctionExpression(node)) {
    return false;
  }
  const { at, parent: call } = useOf(node);
  if (!isCallExpression(call) || !isExpression(at) || call.arguments.indexOf(at) !== 0) {
    return false;
  }
  const method = methodOf(unwrapped(call.expression));
  return (
    method !== undefined &&
    ON_WRITE.has(method.name) &&
    reachesBuilder(method.of, (specifier) => COLUMNS.has(specifier))
  );
}
