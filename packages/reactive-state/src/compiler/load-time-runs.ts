import {
  type AwaitExpression,
  type BinaryExpression,
  type CallExpression,
  type Decorator,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isDecorator,
  isElementAccessExpression,
  isForOfStatement,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSourceFile,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isTaggedTemplateExpression,
  type NewExpression,
  type Node,
  SyntaxKind,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import {
  carries,
  givenTo,
  isInert,
  isWrittenInPlace,
  type Kind,
  nameKind,
  type Reading,
  spreadOf,
  valueKind,
  type Walked,
} from './language-values.ts';
import type { Names } from './load-time-names.ts';
import { isOwnClass, isOwnTarget } from './load-time-owned.ts';
import { argumentsOf, type Called, callsHanded, isWalked } from './load-time-writes.ts';
import { isTypeOnly } from './scope.ts';
import { writtenBy } from './written.ts';

/**
 * What one node of what a module runs as it loads runs that can read the database or make a query
 * builder (`load-time-calls.ts` walks them): a call, a `new` or a tag of a value that is not
 * harmless, of the application's; a decorator of any but a builder's, the framework's or another
 * package's; what a harmless call is handed that is neither inert nor a function written in place,
 * and so of a method of the language's that calls what it is handed, of what a builder answers; a
 * builder's class, or what may hold one, made anew, bound, handed to a call the code does not show
 * the language's, to `Reflect`'s or to `Object.create`, or written into what is not the module's
 * own; a name of the database handed to a builder's call or tag; an assignment of what is not
 * inert into what is not the module's own; an `await` of anything but the framework's call; a
 * `for await`. Each says what it found and what the reason is to say to do (`Remedy`).
 */

/** How long a reason quotes the code it names, at most. */
const QUOTED = 60;

/**
 * What a reason says to do of what counts: run it in the function that reads, or make the value of
 * literals alone; of a value of a module that is not apart, take it from one that is; of a schema's
 * call of such a module's function, a constant of columns, spread.
 */
export type Remedy = 'columns' | 'module' | 'reads';

/** What runs as a module loads, as a reason says it, and what to do of it. */
export interface Found {
  readonly said: string;
  readonly remedy: Remedy;
}

/** A function written in place a harmless call is handed, which it may run now. */
export interface Handing {
  /** What its parameters hold (`givenTo`). */
  readonly given: Kind;
  /** The call, as a reason names it: `` `ROLES.map(…)` ``, `` the tag `sql` ``. */
  readonly to: string;
  /**
   * Whether the call is of what the code does not show the language's: it may run it, or keep it.
   */
  readonly may: boolean;
}

/** The walk of what a module runs as it loads. */
export interface Walk extends Names {
  /** The functions written in place that a harmless call is handed (`Handing`). */
  readonly handed: Map<Node, Handing>;
  /** The module's own functions followed into, each with what it was given last. */
  readonly followed: Map<Node, Kind>;
}

/**
 * What a node runs: what counts, or a function of the module's own to follow into, given `given`.
 */
export type Ran =
  | { readonly found: Found }
  | { readonly follow: Walked; readonly given: Kind }
  | undefined;

/**
 * `node`'s text as a reason quotes it: on one line — `orm.select` of `orm\n  .select` — and cut
 * where it is long.
 */
export function quoted(node: Node): string {
  const text = node
    .getText()
    .split('\n')
    .map((line) => line.trim())
    .join('');
  return text.length > QUOTED ? `${text.slice(0, QUOTED)}…` : text;
}

/** What `node` is reached from, down its members, calls and tags: `hooks` of `hooks.map(…)`. */
function rootOf(node: Expression): Expression {
  let at = unwrapped(node);
  for (;;) {
    if (
      isPropertyAccessExpression(at) ||
      isElementAccessExpression(at) ||
      isCallExpression(at) ||
      isNewExpression(at)
    ) {
      at = unwrapped(at.expression);
    } else if (isTaggedTemplateExpression(at)) {
      at = unwrapped(at.tag);
    } else {
      return at;
    }
  }
}

/** The name `node` is reached from (`rootOf`), where it is a name. */
function rootName(node: Expression): Identifier | undefined {
  const root = rootOf(node);
  return isIdentifier(root) ? root : undefined;
}

/** The import of a module that is not apart `node` is reached from, as `Names.reaches` holds it. */
function importOf(node: Expression, walk: Walk): Identifier | undefined {
  const root = rootName(node);
  return root !== undefined && walk.reading.free.has(root) && walk.reaches.has(root.text)
    ? root
    : undefined;
}

/** What `value`, an array or an object literal, holds: its elements, or its properties' values. */
function heldValues(value: Expression): readonly Expression[] {
  if (isArrayLiteralExpression(value)) {
    return value.elements.map((each) => spreadOf(each));
  }
  if (!isObjectLiteralExpression(value)) {
    return [];
  }
  return value.properties.flatMap((property) => {
    if (isPropertyAssignment(property)) {
      return [property.initializer];
    }
    if (isSpreadAssignment(property)) {
      return [property.expression];
    }
    return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
      ? [property.name]
      : [];
  });
}

/**
 * The first import of a module that is not apart an array or an object `node` holds, at any depth.
 */
function heldImport(node: Expression, walk: Walk): Identifier | undefined {
  const pending: Expression[] = [node];
  for (let at = pending.shift(); at !== undefined; at = pending.shift()) {
    const value = unwrapped(at);
    const held = heldValues(value);
    const found = held.length === 0 ? importOf(value, walk) : undefined;
    if (found !== undefined) {
      return found;
    }
    pending.push(...held);
  }
  return undefined;
}

/**
 * How a reason names the module `name` is imported of:
 * `` of `@/schema`, a module that reaches a builder ``.
 */
function moduleOf(name: Identifier, walk: Walk): string {
  const reached = walk.reaches.get(name.text);
  return reached === undefined
    ? ''
    : `of \`${reached.specifier}\`, a module that reaches ${reached.reached}`;
}

/**
 * Whether `node` stands within what a builder's call or `new` is handed, outside any function:
 * `id()` of `sqliteTable('t', { id: id() })`, a table's columns.
 */
function isWithinBuilt(node: Node, walk: Walk): boolean {
  let child = node;
  for (let at = node.parent; !isSourceFile(at) && !isWalked(at); at = at.parent) {
    const handed: readonly Node[] =
      isCallExpression(at) || isNewExpression(at) ? (at.arguments ?? []) : [];
    if (handed.includes(child) && (isCallExpression(at) || isNewExpression(at))) {
      const kind = calleeKind(at, walk.reading);
      if (kind === 'builder' || kind === 'maker') {
        return true;
      }
    }
    child = at;
  }
  return false;
}

/**
 * What runs, as a reason says it — `runs` and `shown`, `` `orm.select()` `` or `` the tag `sql` ``
 * — and the module its callee is of, or the import of one an array or an object it is reached from
 * holds (`heldImport`): of a module that reaches a builder alone, within what a builder's call is
 * handed, a schema's columns to make a constant of.
 */
function running(shown: string, callee: Expression, walk: Walk): Found {
  const of = importOf(callee, walk);
  const held = of === undefined ? heldImport(rootOf(callee), walk) : undefined;
  const named = of ?? held;
  if (named === undefined) {
    return { remedy: 'reads', said: `runs ${shown}` };
  }
  const columns =
    walk.reaches.get(named.text)?.reached === 'a builder' && isWithinBuilt(callee, walk);
  const clause =
    held === undefined
      ? moduleOf(named, walk)
      : `of what holds \`${held.text}\` ${moduleOf(held, walk)}`;
  return { remedy: columns ? 'columns' : 'module', said: `runs ${shown}, ${clause}` };
}

/** What a harmless call is handed that counts, as a reason says it, and the module it is of. */
function handing(value: Expression, to: string, walk: Walk): Found {
  const of = importOf(value, walk);
  const held = of === undefined ? heldImport(value, walk) : undefined;
  let clause = '';
  if (of !== undefined) {
    clause = `, ${moduleOf(of, walk)},`;
  } else if (held !== undefined) {
    clause = `, which holds \`${held.text}\` ${moduleOf(held, walk)},`;
  }
  return {
    remedy: clause === '' ? 'reads' : 'module',
    said: `hands \`${quoted(value)}\`${clause} to ${to}`,
  };
}

/**
 * How a call names itself in a route's reason: its callee nearest what it is reached from,
 * `orm.select(…)` of `orm.select({ … }).from(projects).$dynamic()`; `(…)()` of a function written
 * in place.
 */
function callLabel(call: CallExpression): string {
  let first = call;
  for (let at = unwrapped(call.expression); ;) {
    if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
      at = unwrapped(at.expression);
    } else if (isCallExpression(at)) {
      first = at;
      at = unwrapped(at.expression);
    } else {
      break;
    }
  }
  const callee = unwrapped(first.expression);
  if (isWrittenInPlace(callee)) {
    return '(…)()';
  }
  return `${quoted(callee)}(${first.arguments.length === 0 ? '' : '…'})`;
}

/** How a call or a `new` that runs the application's code names itself: `runs \`orm.select()\``. */
function ran(call: CallExpression | NewExpression, walk: Walk): Found {
  if (isCallExpression(call)) {
    return running(`\`${callLabel(call)}\``, call.expression, walk);
  }
  const shown = `new ${quoted(call.expression)}(${(call.arguments ?? []).length === 0 ? '' : '…'})`;
  const found = running(`\`${shown}\``, call.expression, walk);
  // A class of its own, moved into a module of its own, would be an apart import's.
  return isOwnClass(unwrapped(call.expression), walk) ? { ...found, remedy: 'module' } : found;
}

/**
 * How a harmless call names itself as what is handed to it: `` `new Set(…)` ``,
 * `` `ROLES.map(…)` ``.
 */
function calledAs(call: CallExpression | NewExpression): string {
  return `\`${isNewExpression(call) ? 'new ' : ''}${quoted(call.expression)}(…)\``;
}

/** What the code `call` runs is: of what it is called on, or of the name it calls. */
function calleeKind(call: CallExpression | NewExpression, reading: Reading): Kind {
  const callee = unwrapped(call.expression);
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    return valueKind(callee.expression, reading);
  }
  return isIdentifier(callee) ? nameKind(callee, reading) : valueKind(callee, reading);
}

/** The module's own function `name` calls, to be followed into, where it is one. */
function followable(name: Node, walk: Walk): Walked | undefined {
  return isIdentifier(name) && walk.reading.free.has(name) && !walk.reading.imports.has(name.text)
    ? walk.functions.get(name.text)
    : undefined;
}

/**
 * How much of the module's own a function is given: harmless values, what may hold a builder's,
 * any.
 */
function rank(kind: Kind): number {
  if (kind === 'harmless') {
    return 0;
  }
  return isInert(kind) ? 1 : 2;
}

/**
 * Follows into `fn`, a function of the module's own `call` calls: given harmless values where the
 * call hands harmless values alone, what may hold a builder's of inert ones, the module's own of
 * any other or a function written in place — which the followed body reads as its parameter, and is
 * not walked itself — once a walk, and again where it is given more than before. What the call
 * answers is read apart (`valueKind`).
 */
function follow(call: Called | undefined, fn: Walked, walk: Walk): Ran {
  const handed = call === undefined ? undefined : argumentsOf(call);
  const given =
    handed === undefined || handed.some((each) => isWrittenInPlace(unwrapped(each)))
      ? 'application'
      : givenTo(handed, 'harmless', walk.reading);
  const before = walk.followed.get(fn);
  if (before !== undefined && rank(given) <= rank(before)) {
    return undefined;
  }
  walk.followed.set(fn, given);
  return { follow: fn, given };
}

/**
 * Whether `call` is the language's, as far as the code shows: of a global or a literal, through the
 * constants of the top level that hold one. Of an import or a parameter, it may keep what it is
 * handed, or run it later.
 */
function isLanguage(call: Called, walk: Walk): boolean {
  const seen = new Set<string>();
  for (let root = rootName(isTaggedTemplateExpression(call) ? call.tag : call.expression); ;) {
    if (root === undefined) {
      return true;
    }
    if (!walk.reading.free.has(root) || walk.reading.imports.has(root.text)) {
      return false;
    }
    const initializer = walk.initializers.get(root.text);
    if (!walk.reading.declared.has(root.text)) {
      return true;
    }
    if (initializer === undefined || seen.has(root.text)) {
      return false;
    }
    seen.add(root.text);
    root = rootName(initializer);
  }
}

/** The methods of a function that call it, or bind it to be called: `bind`, `call`, `apply`. */
const INVOKING: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/**
 * The functions of the language's that call what they are handed, or make a value of it anew —
 * of a class's prototype, `Object.create(QueryBuilder.prototype)` — by their globals.
 */
const REFLECTING: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Object', new Set(['create'])],
  ['Reflect', new Set(['apply', 'construct'])],
]);

/**
 * What `node` is, through the constants of the top level that only name another value, as
 * `isLanguage` follows them: `Reflect.construct` of `construct`, of `const construct =
 * Reflect.construct`; `Reflect` of `reflect`, of `const reflect = Reflect`.
 */
function aliasOf(node: Expression, walk: Walk): Expression {
  const seen = new Set<string>();
  let at = unwrapped(node);
  while (
    isIdentifier(at) &&
    walk.reading.free.has(at) &&
    walk.reading.declared.has(at.text) &&
    !walk.reading.imports.has(at.text) &&
    !seen.has(at.text)
  ) {
    const initializer = walk.initializers.get(at.text);
    if (initializer === undefined) {
      break;
    }
    seen.add(at.text);
    at = unwrapped(initializer);
  }
  return at;
}

/** A member an expression reads, by its name, with what it reads it of. */
interface MemberRead {
  readonly name: string;
  readonly of: Expression;
}

/** The member `callee` reads, by its name or by text in brackets, with what it reads it of. */
function memberRead(callee: Expression): MemberRead | undefined {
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
 * Whether `call` is `Reflect.construct(…)`, `Reflect.apply(…)` or `Object.create(…)` of their
 * globals, by whatever name a constant of the top level gives the function or its global
 * (`aliasOf`).
 */
function isReflecting(call: Called, walk: Walk): boolean {
  const member = isTaggedTemplateExpression(call)
    ? undefined
    : memberRead(aliasOf(call.expression, walk));
  if (member === undefined) {
    return false;
  }
  const held = aliasOf(member.of, walk);
  return (
    isIdentifier(held) &&
    REFLECTING.get(held.text)?.has(member.name) === true &&
    walk.reading.free.has(held) &&
    !walk.reading.declared.has(held.text) &&
    !walk.reading.imports.has(held.text)
  );
}

/**
 * The first of `handed` that reads, outside a function's body and the types, a name the module
 * holds the database by (`Names.handles`): `orm` of `aliasedTable(orm, 'x')`.
 */
function handleIn(handed: readonly Expression[], walk: Walk): Expression | undefined {
  for (const each of handed) {
    const pending: Node[] = [each];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isIdentifier(node) && walk.reading.free.has(node) && walk.handles.has(node.text)) {
        return spreadOf(each);
      }
      if (!isWalked(node) && !isWrittenInPlace(node) && !isTypeOnly(node)) {
        node.forEachChild((child) => {
          pending.push(child);
        });
      }
    }
  }
  return undefined;
}

/**
 * What `call`, of the language's, writes into, where that is not the module's own (`isOwnTarget`):
 * `getContainer()` of `Object.assign(getContainer(), more)`, `c` of `c.push(Made)` of
 * `const c = getContainer()`.
 */
function writtenAway(call: Called, walk: Walk): Node | undefined {
  const written = isCallExpression(call) ? writtenBy(call) : undefined;
  return written === undefined || isOwnTarget(written, walk, false) ? undefined : written;
}

/**
 * What a harmless call of what `receiver` is, handed `handed`, runs or keeps that counts — a value
 * that is neither inert nor a function written in place, which it may run; a builder's class, or
 * what may hold one, handed to a call the code does not show the language's or to `Reflect`'s,
 * which may make it anew, or written by the language's into what is not the module's own — and,
 * of each function written in place, the body it may run now (`Walk.handed`), given what it gives
 * it (`givenTo`).
 */
function handedRuns(call: Called, to: string, receiver: Kind, walk: Walk): Ran {
  const handed = argumentsOf(call);
  const may = !isLanguage(call, walk);
  const away = writtenAway(call, walk);
  for (const each of handed) {
    const value = unwrapped(each);
    const kind = isWalked(value) ? 'harmless' : valueKind(spreadOf(each), walk.reading);
    if (!isInert(kind)) {
      return { found: handing(spreadOf(each), to, walk) };
    }
    if (carries(kind) && (may || isReflecting(call, walk))) {
      const said = `hands \`${quoted(spreadOf(each))}\` to ${to}, which may make it anew as the module loads`;
      return { found: { remedy: 'reads', said } };
    }
    // What it writes into is no value it writes there: `c` of `Object.assign(c, { QueryBuilder })`.
    if (away !== undefined && each !== away && carries(kind)) {
      const said = `writes \`${quoted(spreadOf(each))}\` into \`${quoted(away)}\``;
      return { found: { remedy: 'reads', said } };
    }
  }
  const given = givenTo(handed, receiver, walk.reading);
  for (const each of handed) {
    const value = unwrapped(each);
    if (isArrowFunction(value) || isFunctionExpression(value)) {
      walk.handed.set(value, { given, may, to });
    }
  }
  return undefined;
}

/**
 * What `call` runs of the application's code: a function or a class written in place, called; a
 * call of the module's own function, followed into; of the application's code, itself; of a
 * builder, a `new` alone, and of what may hold one; of the framework or another package, nothing;
 * of the language's or an apart module's, what it is handed (`handedRuns`), and so of a method of
 * the language's that calls what it is handed, of what a builder answers (`callsHanded`).
 */
function callRuns(call: CallExpression | NewExpression, walk: Walk): Ran {
  const callee = unwrapped(call.expression);
  if (isWrittenInPlace(callee)) {
    return { found: ran(call, walk) };
  }
  const own = isCallExpression(call) ? followable(callee, walk) : undefined;
  if (own !== undefined) {
    return follow(call, own, walk);
  }
  const kind = calleeKind(call, walk.reading);
  if (isNewExpression(call) ? kind === 'builder' || carries(kind) : isInvoking(call, kind)) {
    return { found: ran(call, walk) };
  }
  // An array a builder answers runs what its method is handed, as the language's does.
  if (kind === 'builder' && callsHanded(call)) {
    return handedRuns(call, calledAs(call), 'harmless', walk);
  }
  if (kind === 'builder' || kind === 'maker') {
    return builderRuns(call, calledAs(call), walk);
  }
  if (kind === 'harmless' || kind === 'holder') {
    return handedRuns(call, calledAs(call), kind, walk);
  }
  return kind === 'application' ? { found: ran(call, walk) } : undefined;
}

/** Whether `call`, of what is of `kind`, calls a builder's class, or binds it: `QueryBuilder.call(…)`. */
function isInvoking(call: CallExpression, kind: Kind): boolean {
  const callee = unwrapped(call.expression);
  return carries(kind) && isPropertyAccessExpression(callee) && INVOKING.has(callee.name.text);
}

/**
 * What a builder's call, or its tag, runs that counts: none of Drizzle's code, but a name of the
 * database it is handed (`handleIn`), which what it answers would hold.
 */
function builderRuns(call: Called, to: string, walk: Walk): Ran {
  const handle = handleIn(argumentsOf(call), walk);
  return handle === undefined
    ? undefined
    : { found: { remedy: 'reads', said: `hands \`${quoted(handle)}\` to ${to}` } };
}

/**
 * What a decorator runs: a function of the module's own, followed into, handed the class; any
 * other but a builder's, the framework's or another package's, handed the application's class or
 * member as the class is defined.
 */
function decoratorRuns(decorator: Decorator, walk: Walk): Ran {
  const expression = unwrapped(decorator.expression);
  const own = followable(expression, walk);
  if (own !== undefined) {
    return follow(undefined, own, walk);
  }
  const kind = valueKind(expression, walk.reading);
  return kind === 'builder' || kind === 'maker' || kind === 'framework' || kind === 'other'
    ? undefined
    : { found: running(`\`@${quoted(expression)}\``, expression, walk) };
}

/**
 * What a tagged template runs: its tag, of the application's; of the language's or an apart
 * module's, what it is handed, as a call is (`handedRuns`); of a builder's, the framework's or
 * another package's, nothing.
 */
function tagRuns(node: TaggedTemplateExpression, walk: Walk): Ran {
  const kind = valueKind(node.tag, walk.reading);
  if (kind === 'application') {
    return { found: running(`the tag \`${quoted(node.tag)}\``, node.tag, walk) };
  }
  const to = `the tag \`${quoted(node.tag)}\``;
  if (kind === 'builder' || kind === 'maker') {
    return builderRuns(node, to, walk);
  }
  return kind === 'harmless' || kind === 'holder' ? handedRuns(node, to, kind, walk) : undefined;
}

/** Whether `node` assigns: `=`, `??=`, `+=` and their like. */
export function isAssignment(node: Node): node is BinaryExpression {
  if (!isBinaryExpression(node)) {
    return false;
  }
  const operator = node.operatorToken.kind;
  return operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment;
}

/**
 * What `node`, an assignment that runs as the module loads, writes where it counts: what is not
 * inert, into what is not the module's own (`isOwnTarget`). It is read after what it assigns, whose
 * calls count first.
 */
export function assignmentRuns(node: BinaryExpression, walk: Walk): Found | undefined {
  const kind = valueKind(node.right, walk.reading);
  if ((isInert(kind) && !carries(kind)) || isOwnTarget(node.left, walk, true)) {
    return undefined;
  }
  return {
    remedy: 'reads',
    said: `writes \`${quoted(node.right)}\` into \`${quoted(node.left)}\``,
  };
}

/** Whether `await` waits for a call of the framework's, by a name its file imports it by. */
function awaitsFramework(awaited: AwaitExpression, reading: Reading): boolean {
  const value = unwrapped(awaited.expression);
  if (!isCallExpression(value)) {
    return false;
  }
  const callee = unwrapped(value.expression);
  return isIdentifier(callee) && nameKind(callee, reading) === 'framework';
}

/**
 * Whether `call` loads a module it names, `import('./x')` or `require('./x')` of the global loader:
 * a load, whose module's own code is judged as any module's.
 */
function loadsNamed(call: CallExpression, reading: Reading): boolean {
  const callee = unwrapped(call.expression);
  const [specifier] = call.arguments;
  return (
    callee.kind === SyntaxKind.ImportKeyword ||
    (isIdentifier(callee) &&
      callee.text === 'require' &&
      reading.free.has(callee) &&
      !reading.declared.has(callee.text) &&
      specifier !== undefined &&
      isStringLiteral(specifier))
  );
}

/** What `node`, which runs as its module loads, runs of the application's code, if it does. */
export function runsAt(node: Node, walk: Walk): Ran {
  if ((isCallExpression(node) && !loadsNamed(node, walk.reading)) || isNewExpression(node)) {
    return callRuns(node, walk);
  }
  if (isTaggedTemplateExpression(node)) {
    return tagRuns(node, walk);
  }
  if (isDecorator(node)) {
    return decoratorRuns(node, walk);
  }
  if (isAwaitExpression(node)) {
    if (awaitsFramework(node, walk.reading)) {
      return undefined;
    }
    const value = unwrapped(node.expression);
    const said = `runs \`await ${isCallExpression(value) ? callLabel(value) : quoted(value)}\``;
    return { found: { remedy: 'reads', said } };
  }
  return isForOfStatement(node) && node.awaitModifier !== undefined
    ? { found: { remedy: 'reads', said: 'runs `for await (…)`' } }
    : undefined;
}
