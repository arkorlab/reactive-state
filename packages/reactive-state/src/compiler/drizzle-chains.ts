import { type Expression, isCallExpression, isPropertyAccessExpression } from 'typescript/ast';

import { unwrapped } from './bounded.ts';

/**
 * Which calls of a method of what a builder of Drizzle's made answer a builder's value in turn, as
 * two readings ask of a constant: what a module holds (`module-state.ts`) and what a builder made
 * (`drizzle-built.ts`). A constant of a chain of them, called on a builder's call or on a name that
 * holds what a builder made, holds a builder's value as one call does —
 * `sqliteView('open_todos').as(…)`, `integer('created_at').notNull()`,
 * `` sql`count(*)`.mapWith(Number) `` — where each step is one of them, called by its name. Any
 * other method may answer what is none: `toQuery` of a fragment, a plain object of the query's
 * text and its parameters; a method of the language's, a list or text of its own. Read them again
 * whenever the dependency is upgraded.
 */

/**
 * The methods of a builder's value that answer a builder's value (`drizzle-orm` 0.45.4). A column's
 * builder's modifiers each set an option and answer the builder itself: `ColumnBuilder`'s `$type`,
 * `notNull`, `default`, `$defaultFn`, `$default`, `$onUpdateFn`, `$onUpdate` and `primaryKey`;
 * SQLite's and PostgreSQL's `references`, `unique` and `generatedAlwaysAs`; `defaultNow` of a
 * timestamp's and a date's, `defaultRandom` of a UUID's, and `generatedAlwaysAsIdentity` and
 * `generatedByDefaultAsIdentity` of an integer's; and PostgreSQL's `array` answers an array's
 * builder of it. A fragment's `mapWith`, `inlineParams` and `append` answer the fragment, and `as`
 * the fragment or the fragment aliased (`SQL.Aliased`). A view's builder's `as` and `existing`
 * answer the view, and PostgreSQL's `with`, and its materialized view's `using`, `tablespace` and
 * `withNoData`, answer the builder. None of `toQuery`, a plain object; nor of `getSQL`, a fragment —
 * the fragment itself, or one made anew of a view or a schema — which is a builder's value too, but
 * which no module holds; nor of `if`, a fragment or none.
 */
const CHAINING: ReadonlySet<string> = new Set([
  '$default',
  '$defaultFn',
  '$onUpdate',
  '$onUpdateFn',
  '$type',
  'append',
  'array',
  'as',
  'default',
  'defaultNow',
  'defaultRandom',
  'existing',
  'generatedAlwaysAs',
  'generatedAlwaysAsIdentity',
  'generatedByDefaultAsIdentity',
  'inlineParams',
  'mapWith',
  'notNull',
  'primaryKey',
  'references',
  'tablespace',
  'unique',
  'using',
  'with',
  'withNoData',
]);

/**
 * The step of `CHAINING` named as a method of the language's too: a list's `with` answers a list
 * of its own. Taken only where another step is called on what it answers, which no list has.
 */
const LISTS_TOO = 'with';

/**
 * What `value` is a chain of a builder's own methods on (`CHAINING`), each by its name:
 * `sqliteView('open_todos')` of `sqliteView('open_todos').as(…)`, `REMAINING` of
 * `REMAINING.mapWith(Number)`; `value` itself, past casts, where it calls none. None where its last
 * step is `with` (`LISTS_TOO`).
 */
export function chainBase(value: Expression): Expression | undefined {
  let at = unwrapped(value);
  for (let last = true; ; last = false) {
    const callee = isCallExpression(at) ? unwrapped(at.expression) : undefined;
    if (callee === undefined || !isPropertyAccessExpression(callee)) {
      return at;
    }
    const step = callee.name.text;
    if (!CHAINING.has(step)) {
      return at;
    }
    if (last && step === LISTS_TOO) {
      return undefined;
    }
    at = unwrapped(callee.expression);
  }
}
