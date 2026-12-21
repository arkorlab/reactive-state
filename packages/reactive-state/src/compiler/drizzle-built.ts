import {
  type Expression,
  type Identifier,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  isTaggedTemplateExpression,
  isVariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isBuilder } from './builders.ts';
import { readsTopLevel } from './database-handle.ts';
import { chainBase } from './drizzle-chains.ts';
import {
  borrowedOf,
  type ClientNames,
  constantOf,
  FOLLOWED,
  importsOf,
  isBuilderName,
  isDrizzleCall,
  memberOf,
  reachesBuilder,
  rootName,
  takenOf,
} from './drizzle-values.ts';
import { type DeclaredValue, exportedValue, settledValue } from './exported-bindings.ts';
import type { Modules } from './modules.ts';
import { constantInitializer } from './nearest-declarations.ts';
import { makerOf } from './schema-makers.ts';

/**
 * What a builder of Drizzle's made, which is no state its module keeps (`drizzle-values.ts`): a
 * constant of a call or a tag reached from an import of a builder — `sqliteTable('todos', { … })`,
 * `pgEnum('status', […])`, `` sql`lower(${todos.title})` `` — or of a call of what a builder made
 * itself, by its name or by one of its methods that make a schema's objects (`schema-makers.ts`): a
 * table a table's maker made, `createTable('projects', { … })` of
 * `const createTable = sqliteTableCreator(…)`, and one a schema made,
 * `app.table('audit', { … })` of `const app = pgSchema('app')`, the maker in the module or
 * imported. The constant is found where the name is declared, or in the module of the
 * application's that declares what it is imported of, through the modules that export it again —
 * `export { … } from`, `export *` (`exported-bindings.ts`); of a member read off the whole of a
 * module, by its name or by text in brackets, `schema.todos` and `schema['todos']` of
 * `import * as schema`, it is what the module exports by that name, and so of a name a constant's
 * pattern takes of one by its key, `todos` of `const { projects, todos } = schema` (not the rest
 * it takes, an object made anew). Not through a whole another module exports by a name,
 * `export * as tables from …`, which `exported-bindings.ts` does not resolve.
 *
 * A call through a name is taken where it calls the name, or one of its methods that make a
 * schema's objects (`makerOf`), and a chain of a builder's own methods (`drizzle-chains.ts`) where
 * what it is called on is a name or such a call: `COUNTED.mapWith(Number)`,
 * `app.view('audit_view').as(…)`. None of a chain through a name that reads on of what a builder
 * made — `todos.status.enumValues.map(…)`, `STATUS.enumValues.map(…)` — nor of another method
 * called on it, `COUNTED.toQuery(…)` of `` const COUNTED = sql`count(*)` ``,
 * `TODOS_NAME.split('_')` of `const TODOS_NAME = getTableName(todos)`: each may answer an object
 * or a list that is the module's own to write. A chain rooted at a builder's own call is taken, as
 * before — `getTableConfig(todos).columns.map(…)`, `pgEnum(…).enumValues.map(…)`,
 * `` sql`…`.queryChunks.slice() `` (`rootName`) — and only `module-state.ts`' `isBuiltShape`
 * keeps a constant of one the module's state. None of the whole of a module itself, read otherwise —
 * `visit(schema)` hands it all; nor of an object or an array a module writes of such values, which
 * is the module's own; nor of a value another declaration than a constant's makes; nor of what a
 * set operator answers, the first query it was handed (`COMBINING`).
 */

/**
 * The set operators a builder exports as functions: each writes the queries it is handed after the
 * first into that first one, and answers it (`drizzle-orm` 0.45.4, `addSetOperators` of each
 * dialect's `select.js`). What one answers is a query builder, which changes itself as it is
 * refined: none of what a builder made that is no state.
 */
const COMBINING: ReadonlySet<string> = new Set([
  'except',
  'exceptAll',
  'intersect',
  'intersectAll',
  'union',
  'unionAll',
]);

/** Whether the name `name` is an import of a set operator of a builder's; none known of a name no import declares. */
function combiningName(name: Identifier): boolean | undefined {
  const imported = readsTopLevel(name) ? importsOf(name.getSourceFile()).get(name.text) : undefined;
  return imported === undefined
    ? undefined
    : isBuilder(imported.specifier) && COMBINING.has(imported.exported);
}

/**
 * Whether `callee` is a set operator of a builder's (`COMBINING`): an import of one under any name,
 * a member of a builder's module, a constant of either, or what a call borrows of one.
 */
function combines(callee: Expression): boolean {
  let at = unwrapped(callee);
  for (let step = 0; step < FOLLOWED.most; step += 1) {
    const borrowed = borrowedOf(at);
    if (borrowed !== undefined) {
      at = borrowed;
    } else if (isIdentifier(at)) {
      const named = combiningName(at);
      // A name no import declares is read on of the constant it is, where it is one.
      const made = named === undefined ? constantInitializer(at) : undefined;
      if (made === undefined) {
        return named === true;
      }
      at = unwrapped(made);
    } else {
      const member = memberOf(at);
      return member !== undefined && COMBINING.has(member.name) && reachesBuilder(member.of);
    }
  }
  return false;
}

/** Whether `value` is what a set operator answers, or a refinement of it: `union(a, b).limit(3)`. */
function isCombined(value: Expression): boolean {
  let at = unwrapped(value);
  for (;;) {
    if (isCallExpression(at)) {
      if (combines(at.expression)) {
        return true;
      }
      at = unwrapped(at.expression);
    } else if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
      at = unwrapped(at.expression);
    } else {
      return false;
    }
  }
}

/**
 * Whether `found`, what a name settles to, is a constant's value a builder made: a call or a tag
 * reached from an import of a builder, or a call made by a name that settles to one in turn
 * (`makerOf`), through as many as `FOLLOWED.most`.
 */
function builtOf(found: DeclaredValue | undefined, modules: Modules): boolean {
  let value = found;
  for (let step = 0; step < FOLLOWED.most; step += 1) {
    if (
      value === undefined ||
      isFunctionDeclaration(value) ||
      isClassDeclaration(value) ||
      !isVariableDeclaration(value.parent)
    ) {
      return false;
    }
    const made = unwrapped(value);
    if ((!isCallExpression(made) && !isTaggedTemplateExpression(made)) || isCombined(made)) {
      return false;
    }
    const root = rootName(made);
    if (root !== undefined && isBuilderName(root)) {
      return true;
    }
    const maker = makerOf(made) ?? chainedOf(made);
    if (maker === undefined || !readsTopLevel(maker)) {
      return false;
    }
    value = settledValue(modules, maker);
  }
  return false;
}

/**
 * The name a chain of a builder's own methods is called on (`chainBase`), where `made` calls one:
 * the name itself, `COUNTED` of `COUNTED.mapWith(Number)`, or the name that makes what it is called
 * on (`makerOf`), `app` of `app.view('v').as(…)`. None of a chain whose last step is `with`.
 */
function chainedOf(made: Expression): Identifier | undefined {
  const base = chainBase(made);
  if (base === undefined || isIdentifier(base)) {
    return base;
  }
  return makerOf(base);
}

/** No name holds the application's Drizzle: what a builder's own call made alone. */
const NO_CLIENTS: ClientNames = { clientsOf: () => new Set(), formals: { holds: () => false } };

/**
 * The function of a builder's that answers a table's record of columns, each member a column — a
 * builder's value — keyed by its name (`drizzle-orm` 0.45.4), it alone: not `getViewSelectedFields`, a view's, which stays kept (a known limit).
 */
const COLUMN_RECORD = 'getTableColumns';

/**
 * Whether `value`, written in place, is what a builder of Drizzle's made, as a constant of it is
 * (`isBuilt`), of a builder's own shape: past a chain of a builder's own methods (`chainBase`), one
 * call or one tag of a name or of a member of names, whose name is itself an import of a builder's,
 * as `builtOf` takes a constant's root (`isBuilderName`) — `integer('created_at').notNull()`,
 * `` sql<number>`count(*)` ``, `asc(todos.title)`, `core.integer('n')`, `getTableColumns(todos)` —
 * and that keeps nothing it is handed (`isDrizzleCall`, of no client's name: not `sql.fromList`).
 * None reached through a constant, which may read on of what a builder made and call the
 * language's method of it, `todos.status.enumValues.map(…)`, `CONFIG.columns.map(…)` of
 * `const CONFIG = getTableConfig(todos)`, `COUNTED.queryChunks.slice()`; nor a table's maker's
 * call, which `isBuilt` reads through the modules; nor a chain that reads on of what a call
 * answers, `` sql`…`.queryChunks.slice() ``; nor what a set operator answers (`isCombined`); nor a
 * query through the application's Drizzle.
 */
export function isBuiltInPlace(value: Expression): boolean {
  const made = chainBase(value);
  if (
    made === undefined ||
    (!isCallExpression(made) && !isTaggedTemplateExpression(made)) ||
    isCombined(made)
  ) {
    return false;
  }
  let callee = unwrapped(isCallExpression(made) ? made.expression : made.tag);
  while (isPropertyAccessExpression(callee)) {
    callee = unwrapped(callee.expression);
  }
  return isIdentifier(callee) && isBuilderName(callee) && isDrizzleCall(made, NO_CLIENTS);
}

/**
 * Whether `value`, written in place, is a call of a builder's that answers a table's record of
 * columns (`COLUMN_RECORD`), by the name its import gives it or as a member:
 * `getTableColumns(todos)`.
 */
export function isColumnsRecord(value: Expression): boolean {
  const made = unwrapped(value);
  if (!isCallExpression(made) || !isBuiltInPlace(made)) {
    return false;
  }
  const callee = unwrapped(made.expression);
  const name = isIdentifier(callee)
    ? importsOf(callee.getSourceFile()).get(callee.text)?.exported
    : memberOf(callee)?.name;
  return name === COLUMN_RECORD;
}

/**
 * Whether `name`, of `file`'s top level, is what a builder of Drizzle's made (see above) — or,
 * where `member` is given, whether the member `member` read off it is, `name` being the whole of a
 * module: none where it is not.
 */
export function isBuilt(file: string, name: string, modules: Modules, member?: string): boolean {
  const sourceFile = modules.parse(file, false).sourceFile;
  const imported = importsOf(sourceFile).get(name);
  const whole = imported?.exported === '*';
  if (member !== undefined || whole) {
    const of = whole ? modules.targetOf(imported.specifier, file).file : undefined;
    return (
      member !== undefined &&
      of !== undefined &&
      builtOf(exportedValue(modules, of, member), modules)
    );
  }
  if (imported === undefined) {
    const declared = constantOf(sourceFile, name);
    if (declared !== undefined) {
      return builtOf(settledValue(modules, declared), modules);
    }
    // A name a constant's pattern takes of a member of the whole of a module, by its key.
    const taken = takenOf(sourceFile, name);
    if (taken === undefined) {
      return false;
    }
    const of = unwrapped(taken.value);
    return isIdentifier(of) && isBuilt(file, of.text, modules, taken.key);
  }
  const target = modules.targetOf(imported.specifier, file).file;
  return (
    target !== undefined && builtOf(exportedValue(modules, target, imported.exported), modules)
  );
}
