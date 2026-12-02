import {
  type BindingElement,
  type CallExpression,
  type Expression,
  type Identifier,
  type Node,
  type SourceFile,
  type Statement,
  type VariableDeclaration,
  SyntaxKind,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportDeclaration,
  isExpression,
  isIdentifier,
  isNamedExports,
  isObjectBindingPattern,
  isOmittedExpression,
  isPropertyAccessExpression,
  isSourceFile,
  isSpreadElement,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  isVariableStatement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { KEY_READERS, globalPathOf, patternKey, useOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import { isWellKnownSymbolPath } from './framed-mutator-keys.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/**
 * What global path a read or unexported constant names, and whether a call of a prototype, key or
 * legacy accessor reader may reach a prototype (`native-prototype-writes.ts`).
 */

/** The objects whose members are the globals. */
export const GLOBAL_OBJECTS: ReadonlySet<string> = new Set([
  'global',
  'globalThis',
  'self',
  'window',
]);

/** The members of a function that call or bind it with what they are given, `Function.call(…)`. */
export const CALLERS: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/** The built-in path of `Reflect.apply`. */
const REFLECT_APPLY = 'Reflect.apply';

/** The natives that answer what a value inherits. */
export const INHERITED: ReadonlySet<string> = new Set([
  'Object.getPrototypeOf',
  'Reflect.getPrototypeOf',
]);

/** Legacy accessor readers, which reach `__proto__`'s getter or setter only by that key. */
const LOOKUPS: ReadonlySet<string> = new Set(['__lookupGetter__', '__lookupSetter__']);

/** The keys a native that reads a key it is given reaches a prototype or a constructor by. */
export const REACHING_READS: ReadonlySet<string> = new Set([
  ...LOOKUPS,
  '__proto__',
  'constructor',
  'prototype',
]);

/** The global paths that answer a symbol, which names no prototype and no constructor. */
const SYMBOLS: ReadonlySet<string> = new Set(['Symbol', 'Symbol.for']);

/** Global holders whose own static functions ignore `this` or construct fresh non-prototype values. */
const SAFE_STATIC_HOLDERS: ReadonlySet<string> = new Set(['Array', 'Object', 'Reflect', 'Symbol']);

/** Inherited or reflective function members that may return, invoke, or mutate `this`. */
const UNSAFE_STATIC_METHODS: ReadonlySet<string> = new Set([
  ...CALLERS,
  ...REACHING_READS,
  '__defineGetter__',
  '__defineSetter__',
  'valueOf',
]);

/** Local names re-exported at top level by `export { … }` or `export default …`. */
const EXPORTED_NAMES = new WeakMap<SourceFile, ReadonlySet<string>>();

/**
 * The names a read of a global goes by, each key read as the compile reads one (`frameMemberName`)
 * — off a global or off an unexported constant that holds one (`unexportedConstant`), alike.
 */
export function globalPath(node: Node): readonly string[] | undefined {
  if (!isExpression(node)) return undefined;
  const names: string[] = [];
  const seen = new Set<Expression>();
  let each = unwrapped(node);
  while (!seen.has(each)) {
    seen.add(each);
    if (isIdentifier(each)) {
      if (!readsBinding(each)) return undefined;
      const direct = globalPathOf(each);
      if (direct !== undefined) return trimmedGlobalPath([...direct, ...names]);
    }
    const next = nextGlobalTarget(each, names);
    if (next === undefined) return undefined;
    each = next;
  }
  return undefined;
}

/** Strips leading global-object segments when followed by the global member they hold. */
export function trimmedGlobalPath(path: string[]): readonly string[] {
  while (path.length > 1 && GLOBAL_OBJECTS.has(path[0] ?? '')) path.shift();
  return path;
}

/** Advances one member access or unexported constant read toward its underlying global root. */
function nextGlobalTarget(each: Expression, names: string[]): Expression | undefined {
  if (isPropertyAccessExpression(each) || isElementAccessExpression(each)) {
    const key = frameMemberName(each);
    if (key === undefined) return undefined;
    names.unshift(key);
    return unwrapped(each.expression);
  }
  if (!isIdentifier(each)) return undefined;
  const held = heldGlobalStep(each);
  if (held === undefined) return undefined;
  if (held.key !== undefined) names.unshift(held.key);
  return held.initializer;
}

/** Follows an identifier read to the initializer of the unexported constant binding it reads. */
function heldGlobalStep(
  name: Identifier,
): { readonly initializer: Expression; readonly key: string | undefined } | undefined {
  const variable = declaringOf(name)?.variable;
  if (
    variable === undefined ||
    !isVariableDeclaration(variable) ||
    variable.initializer === undefined ||
    variableExported(variable)
  )
    return undefined;
  const initializer = unwrapped(variable.initializer);
  if (isIdentifier(variable.name)) {
    return variable.name !== name && assignedTo(variable).length === 0
      ? { initializer, key: undefined }
      : undefined;
  }
  const key = boundElementKey(variable, name);
  return key === undefined ? undefined : { initializer, key };
}

/** Fixed object-pattern key for an unassigned identifier binding `read` inside `variable`. */
function boundElementKey(variable: VariableDeclaration, read: Identifier): string | undefined {
  if (!isObjectBindingPattern(variable.name)) return undefined;
  for (const element of variable.name.elements) {
    if (element.name === undefined || !isIdentifier(element.name)) continue;
    if (element.name.text !== read.text) continue;
    if (!unassignedPatternElement(variable, element) || element.name === read) return undefined;
    return patternKey(element);
  }
  return undefined;
}

/** Whether `element` binds an identifier without rest, default, or reassignment in `variable`. */
export function unassignedPatternElement(
  variable: VariableDeclaration,
  element: BindingElement,
): boolean {
  return (
    element.dotDotDotToken === undefined &&
    element.initializer === undefined &&
    element.name !== undefined &&
    isIdentifier(element.name) &&
    assignedTo(variable, element.name).length === 0
  );
}

/**
 * Whether `variable` binds a single identifier once and keeps it inside its own module: never
 * reassigned, not declared with `export`, and not re-exported from the module's top level.
 */
export function unexportedConstant(variable: VariableDeclaration): boolean {
  return (
    isIdentifier(variable.name) && assignedTo(variable).length === 0 && !variableExported(variable)
  );
}

/** Whether `variable` is declared with `export` or has any bound identifier re-exported at top level. */
export function variableExported(variable: VariableDeclaration): boolean {
  const statement = variable.parent.parent;
  if (!isVariableStatement(statement)) return false;
  if (statement.modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true)
    return true;
  if (!isSourceFile(statement.parent)) return false;
  const exported = exportedNames(variable.getSourceFile());
  return bindingIdentifiers(variable.name).some((bound) => exported.has(bound.text));
}

/** Local binding names exported by `export { … }` or `export default …` in `source`. */
function exportedNames(source: SourceFile): ReadonlySet<string> {
  const known = EXPORTED_NAMES.get(source);
  if (known !== undefined) return known;
  const names = new Set<string>();
  for (const statement of source.statements) addStatementExports(statement, names);
  EXPORTED_NAMES.set(source, names);
  return names;
}

/** Records local names re-exported by one module-level export declaration or assignment. */
function addStatementExports(statement: Statement, names: Set<string>): void {
  if (
    isExportDeclaration(statement) &&
    statement.moduleSpecifier === undefined &&
    statement.exportClause !== undefined &&
    isNamedExports(statement.exportClause)
  ) {
    for (const element of statement.exportClause.elements) {
      if (!element.isTypeOnly) names.add((element.propertyName ?? element.name).text);
    }
    return;
  }
  if (!isExportAssignment(statement)) return;
  const target = unwrapped(statement.expression);
  if (isIdentifier(target)) names.add(target.text);
}

/** Whether `key` answers a symbol: `Symbol(…)`, `Symbol.for(…)`, a well-known one, a constant's. */
export function symbolKey(key: Expression): boolean {
  const value = heldConstant(key);
  if (value === undefined) return false;
  const path = globalPath(isCallExpression(value) ? unwrapped(value.expression) : value);
  if (path === undefined) return false;
  return isCallExpression(value) ? SYMBOLS.has(path.join('.')) : isWellKnownSymbolPath(path);
}

/** What `key` is where it is written, or what a constant never assigned holds; none of a name. */
function heldConstant(key: Expression): Expression | undefined {
  const value = unwrapped(key);
  if (!isIdentifier(value)) return value;
  if (!readsBinding(value)) return undefined;
  const variable = declaringOf(value)?.variable;
  const held =
    variable !== undefined &&
    isVariableDeclaration(variable) &&
    isIdentifier(variable.name) &&
    variable.name !== value &&
    assignedTo(variable).length === 0
      ? variable.initializer
      : undefined;
  return held === undefined ? undefined : unwrapped(held);
}

/** Whether a member read is called as a method of what it is read off. */
export function calledOn(member: Node): boolean {
  const { at, parent } = useOf(member);
  return (
    (isCallExpression(parent) && parent.expression === at) ||
    (isTaggedTemplateExpression(parent) && parent.tag === at)
  );
}

/** Whether a read of `__lookupGetter__` or `__lookupSetter__` may extract `__proto__`'s accessor. */
export function lookupReaches(node: Node, key: string | undefined): boolean {
  if (key === undefined || !LOOKUPS.has(key)) return false;
  if (patternKey(node) !== undefined) return true;
  const { at, parent } = useOf(node);
  if (!isCallExpression(parent) || parent.expression !== at) return true;
  const targetKey = argumentAt(parent, 0);
  if (targetKey === undefined) return true;
  if (symbolKey(targetKey)) return false;
  return framedKeyNames(targetKey)?.every((name) => name !== '__proto__') !== true;
}

/** Whether `node` calls `INHERITED` directly, through `.call`/`.apply`, or via `Reflect.apply`. */
export function answersInherited(node: Node): boolean {
  if (!isCallExpression(node)) return false;
  const callee = unwrapped(node.expression);
  const direct = globalPath(callee)?.join('.') ?? '';
  if (INHERITED.has(direct)) return true;
  if (direct === REFLECT_APPLY) {
    const fn = argumentAt(node, 0);
    return fn !== undefined && INHERITED.has(globalPath(fn)?.join('.') ?? '');
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = frameMemberName(callee);
  if (method !== 'call' && method !== 'apply') return false;
  return INHERITED.has(globalPath(callee.expression)?.join('.') ?? '');
}

/** Whether `node` calls or binds `KEY_READERS` with a key that may reach a prototype or constructor. */
export function readsReachingKey(node: Node): boolean {
  if (!isCallExpression(node)) return false;
  const check = readerKeyArgument(node);
  if (!check.active) return false;
  if (check.key !== undefined && symbolKey(check.key)) return false;
  const names = check.key === undefined ? undefined : framedKeyNames(check.key);
  return names?.every((name) => !REACHING_READS.has(name)) !== true;
}

/** Extracts the key expression passed to a direct, `.call`, `.bind`, `.apply` or `Reflect.apply` reader. */
function readerKeyArgument(call: CallExpression): {
  readonly active: boolean;
  readonly key: Expression | undefined;
} {
  const callee = unwrapped(call.expression);
  const direct = globalPath(callee)?.join('.') ?? '';
  if (KEY_READERS.has(direct)) return { active: true, key: argumentAt(call, 1) };
  if (direct === REFLECT_APPLY) {
    const fn = argumentAt(call, 0);
    const active = fn !== undefined && KEY_READERS.has(globalPath(fn)?.join('.') ?? '');
    return { active, key: active ? secondTupleElement(argumentAt(call, 2)) : undefined };
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee))
    return { active: false, key: undefined };
  const target = globalPath(callee.expression)?.join('.') ?? '';
  if (!KEY_READERS.has(target)) return { active: false, key: undefined };
  const method = frameMemberName(callee);
  if (method === 'call' || method === 'bind') return { active: true, key: argumentAt(call, 2) };
  if (method === 'apply') return { active: true, key: secondTupleElement(argumentAt(call, 1)) };
  return { active: false, key: undefined };
}

/** Whether a member read on a `'reader'` global is a wrapper call checked at its enclosing call. */
export function readerMemberSafe(member: Node): boolean {
  if (!calledOn(member)) return false;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const key = frameMemberName(member) ?? '';
  const target = globalPath(member.expression)?.join('.') ?? '';
  if (KEY_READERS.has(target)) return CALLERS.has(key);
  if (INHERITED.has(target)) return key === 'call' || key === 'apply';
  return false;
}

/** Whether `at` is the `this` argument passed to a built-in static function that cannot expose it. */
export function safeStaticThisArg(call: CallExpression, at: Expression): boolean {
  const target = staticCallerTarget(call, at);
  const path = target === undefined ? undefined : globalPath(target);
  if (path === undefined) return false;
  if (path.length === 1) return SAFE_STATIC_HOLDERS.has(path[0] ?? '');
  if (path.length !== 2) return false;
  const [holder = '', method] = path;
  return (
    SAFE_STATIC_HOLDERS.has(holder) && method !== undefined && !UNSAFE_STATIC_METHODS.has(method)
  );
}

/** The function expression invoked or bound with `at` as its `this` argument, or `undefined`. */
function staticCallerTarget(call: CallExpression, at: Expression): Expression | undefined {
  const callee = unwrapped(call.expression);
  if (globalPath(callee)?.join('.') === REFLECT_APPLY) {
    return argumentAt(call, 1) === at ? argumentAt(call, 0) : undefined;
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  if (!CALLERS.has(frameMemberName(callee) ?? '')) return undefined;
  return argumentAt(call, 0) === at ? callee.expression : undefined;
}

/** Positional call argument at `index` when no preceding argument is a spread. */
export function argumentAt(call: CallExpression, index: number): Expression | undefined {
  const prefix = call.arguments.slice(0, index + 1);
  const item = prefix[index];
  return item !== undefined && prefix.every((each) => !isSpreadElement(each)) ? item : undefined;
}

/** Second element (index `1`) of a fixed array literal when neither slot `0` nor `1` is spread. */
function secondTupleElement(list: Expression | undefined): Expression | undefined {
  const value = list === undefined ? undefined : heldConstant(list);
  if (value === undefined || !isArrayLiteralExpression(value)) return undefined;
  const prefix = value.elements.slice(0, 2);
  const item = prefix[1];
  return item !== undefined &&
    !isOmittedExpression(item) &&
    prefix.every((each) => !isSpreadElement(each))
    ? item
    : undefined;
}
