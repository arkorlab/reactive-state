import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTypeOfExpression,
  isVariableDeclaration,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf, isErased, isTakenApart, readsCodeGlobal, useOf } from './code-globals.ts';
import { loadsComputedAt } from './cross-computed-loads.ts';
import { keptConstant } from './decode-reads.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import { chainWritten, written } from './member-writes.ts';
import {
  globalPath,
  globalReference,
  hasSeparateRuntimeExport,
  loadsRuntimeModule,
  readsCodeImport,
} from './native-prototype-globals.ts';
import { readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import { declaringOf } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';

/**
 * Whether `Function.prototype.bind` stays the native one, read of the whole program in sight: a
 * construction's `.bind` chain is read as the native one (`native-bindings.ts`) only while no
 * module of the application's the compile reads may write `Function.prototype` or its `bind`. A
 * module may do so where it reaches a prototype otherwise than by a named read of its members — a
 * `__proto__`, a `getPrototypeOf` or a `setPrototypeOf` of any receiver; a `constructor` that may
 * be `Function`; `Function` or its `prototype` held, handed on, called, or read by a key the
 * compile cannot read — or where it writes a member named `bind`, or by a key the compile cannot
 * read, of anything: by an assignment, a `delete`, a count, a pattern, an accessor
 * `__defineGetter__` defines, a write of the language's by a key,
 * `Reflect.set(target, key, value)`, or of each entry of what may hold one,
 * `Object.assign(target, source)`, whose functions it holds otherwise than to call them; or where
 * it makes code of text, loads a module of a name it computes, reads what made a value
 * (`readsCodeGlobal`), or holds the global object otherwise than to copy what it reads of it
 * (`globalEscapes`). A module no such reading holds in sight keeps no `.bind` native.
 */

/** The names that reach a prototype, or define an accessor, of any receiver they are read off. */
const REACHING: ReadonlySet<string> = new Set([
  '__defineGetter__',
  '__defineSetter__',
  '__proto__',
  'getPrototypeOf',
  'setPrototypeOf',
]);

/** The language's writes of a member by the key given next: `Reflect.set(target, key, value)`. */
const KEY_WRITERS: ReadonlySet<string> = new Set([
  'Object.defineProperty',
  'Reflect.defineProperty',
  'Reflect.deleteProperty',
  'Reflect.set',
]);

/** The language's writes of each entry of the objects given next: `Object.assign(target, …)`. */
const ENTRY_WRITERS: ReadonlySet<string> = new Set(['Object.assign', 'Object.defineProperties']);

/** The globals that hold those writes, which the code may take them off by another name. */
const WRITER_HOLDERS: ReadonlySet<string> = new Set(['Object', 'Reflect']);

/** The globals that hold every other, or what loads code: the global object, Node's `process`. */
const GLOBAL_HOLDERS: ReadonlySet<string> = new Set([
  'global',
  'globalThis',
  'process',
  'self',
  'window',
]);

/** The operators that compare what they are given, which hold neither. */
const COMPARING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/** What defines an entry of an object, or a member of a class, by its name. */
const DEFINITIONS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.GetAccessor,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.PropertyAssignment,
  SyntaxKind.PropertyDeclaration,
  SyntaxKind.SetAccessor,
  SyntaxKind.ShorthandPropertyAssignment,
]);

/** Each module's answer of `opens`, read once. */
const OPENS = new WeakMap<SourceFile, boolean>();

/**
 * Each module a whole-program reading holds in sight, and whether its program keeps `bind` native.
 */
const SIGHT = new WeakMap<SourceFile, boolean>();

/**
 * Reads the modules `files` — every module of the application's the compile reads — as one
 * program: each keeps `Function.prototype.bind` native only where none of them may write it, nor
 * any other program a reading held it in.
 */
export function prepareNativeBind(
  files: Iterable<string>,
  parse: (file: string) => SourceFile,
): void {
  const sources: SourceFile[] = [];
  for (const file of files) if (isScript(file)) sources.push(parse(file));
  const closed = sources.every((source) => SIGHT.get(source) !== false && !opens(source));
  for (const source of sources) SIGHT.set(source, closed);
}

/** Whether the module of `node` stands in a program read whole that keeps `bind` native. */
export function nativeBindInSight(node: Node): boolean {
  return SIGHT.get(node.getSourceFile()) === true;
}

/** Whether the module `source` may write `Function.prototype` or its `bind` (`opensAt`). */
function opens(source: SourceFile): boolean {
  const known = OPENS.get(source);
  if (known !== undefined) return known;
  let found = false;
  const visit = (node: Node): void => {
    if (found || isErased(node)) return;
    found = opensAt(node);
    if (!found) node.forEachChild(visit);
  };
  source.forEachChild(visit);
  OPENS.set(source, found);
  return found;
}

/** Whether `node` may write `Function.prototype` or its `bind`, or reach what may. */
function opensAt(node: Node): boolean {
  const native = globalPath(node);
  if (
    readsCodeImport(node) ||
    (native?.[0] === 'process' && globalReference(native) === 'loader')
  ) {
    const { at, parent } = useOf(node);
    return !tested(at, parent);
  }
  if (reachingName(node)) return true;
  if ((isPropertyAccessExpression(node) || isElementAccessExpression(node)) && writesKey(node))
    return true;
  const path = globalPathOf(node)?.join('.');
  if (path === 'Function') return functionUse(node);
  if (path !== undefined && WRITER_HOLDERS.has(path)) return holderEscapes(node);
  if (path !== undefined && GLOBAL_HOLDERS.has(path)) return globalEscapes(node);
  if (path !== undefined && (KEY_WRITERS.has(path) || ENTRY_WRITERS.has(path)))
    return writerUse(node, path);
  return readsCodeGlobal(node) || loadsRuntimeModule(node) || loadsComputedAt(node, true);
}

/**
 * Whether `node` is a name that reaches a prototype or defines an accessor (`REACHING`), written
 * where the code reads or writes it — a member's, a key, a pattern's, a name of its own — but as
 * the name of what an object written as a value, or a class, defines: `{ __proto__: null }`, a
 * trap `getPrototypeOf() { … }`, which reads nothing of another.
 */
function reachingName(node: Node): boolean {
  if (!isIdentifier(node) && !isStringLiteral(node) && !isNoSubstitutionTemplateLiteral(node))
    return false;
  if (!REACHING.has(node.text)) return false;
  const { parent } = node;
  if (!DEFINITIONS.has(parent.kind) || (parent as { readonly name?: Node }).name !== node)
    return true;
  return isObjectLiteralExpression(parent.parent) && isTakenApart(parent.parent);
}

/**
 * Whether `member` is written (`written`) by a key that may be `bind`: of that name, or of one the
 * compile cannot read.
 */
function writesKey(member: PropertyAccessExpression | ElementAccessExpression): boolean {
  const names = isPropertyAccessExpression(member)
    ? [member.name.text]
    : framedKeyNames(member.argumentExpression);
  return (names === undefined || names.includes('bind')) && written(member);
}

/**
 * Whether `at` stands where `parent` asks only what it is, or what it holds of a name: `typeof`,
 * `instanceof`, a comparison, `in`.
 */
function tested(at: Node, parent: Node): boolean {
  if (isTypeOfExpression(parent)) return true;
  if (!isBinaryExpression(parent)) return false;
  const { kind } = parent.operatorToken;
  return (
    COMPARING.has(kind) ||
    ((kind === SyntaxKind.InstanceOfKeyword || kind === SyntaxKind.InKeyword) &&
      parent.right === at)
  );
}

/** The member `parent` reads off `at` by a key the compile reads, where it is one. */
function namedMember(at: Node, parent: Node): Node | undefined {
  return (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at &&
    frameMemberName(parent) !== undefined
    ? parent
    : undefined;
}

/**
 * Whether a read of the global `Function`, `node`, may reach its prototype otherwise than by a
 * named read of a member of it that no write ends (`chainWritten`), `Function.prototype.toString`:
 * anything but that and a test of what a value is. A call of it, or of a member of its own, makes
 * code of text.
 */
function functionUse(node: Node): boolean {
  const { at, parent } = useOf(node);
  if (tested(at, parent)) return false;
  const prototype = namedMember(at, parent);
  if (prototype === undefined || frameMemberName(prototype) !== 'prototype') return true;
  const used = useOf(prototype);
  const read = namedMember(used.at, used.parent);
  return read === undefined || chainWritten(read);
}

/**
 * Whether `Object` or `Reflect`, `node`, is held or handed on where it stands, so that a write of
 * the language's it holds may be called by another name: anything but a call or a construction of
 * it, a test of what a value is, and a member read by a name, which `writerUse` reads.
 */
function holderEscapes(node: Node): boolean {
  const { at, parent } = useOf(node);
  if (tested(at, parent)) return false;
  if ((isCallExpression(parent) || isNewExpression(parent)) && parent.expression === at)
    return false;
  return namedMember(at, parent) === undefined;
}

/**
 * Whether the global object or `process`, `node`, is held or handed on where it stands, so that
 * what it holds — `eval`, `Function`, `Object` — is reached by a name the compile reads not:
 * anything but a test, a member read by a name, which the reader reads as that global's, a member
 * read by another key whose value is only copied (`copied`), and a `const` given it whose every
 * read is a member read so copied — `{ ...held[COUNTS] }` of `const held = globalThis`.
 */
function globalEscapes(node: Node): boolean {
  const { at, parent } = useOf(node);
  if (tested(at, parent) || namedMember(at, parent) !== undefined) return false;
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent))
    return parent.expression !== at || !copied(parent);
  if (!isVariableDeclaration(parent) || !isExpression(at) || parent.initializer !== at) return true;
  return !keptConstant(parent) || !aliasCopied(parent);
}

/**
 * Whether what the member read `member` answers is only copied: spread into an object, or tested.
 */
function copied(member: Node): boolean {
  const { at, parent } = useOf(member);
  return isSpreadAssignment(parent) || tested(at, parent);
}

/**
 * Whether every read of the name the `const` `declaration` declares is a member read off it whose
 * value is only copied (`copied`); none of a name it takes apart.
 */
function aliasCopied(declaration: VariableDeclaration): boolean {
  const { name } = declaration;
  if (!isIdentifier(name) || hasSeparateRuntimeExport(declaration)) return false;
  let escaped = false;
  const visit = (node: Node): void => {
    if (escaped || isErased(node)) return;
    if (node !== name && isIdentifier(node) && node.text === name.text && readsBinding(node)) {
      const { at, parent } = useOf(node);
      escaped =
        declaringOf(node)?.variable === declaration &&
        (!(isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) ||
          parent.expression !== at ||
          !copied(parent));
    }
    node.forEachChild(visit);
  };
  declaration.getSourceFile().forEachChild(visit);
  return !escaped;
}

/**
 * Whether a write of the language's, `node` read by its `path`, may write `bind`, or a member by a
 * key the compile cannot read: called, by such a key (`keyWrites`) or of the entries of what may
 * hold one (`entryWrites`); held or handed on, of any.
 */
function writerUse(node: Node, path: string): boolean {
  const { at, parent } = useOf(node);
  if (!isCallExpression(parent) || parent.expression !== at) return true;
  return KEY_WRITERS.has(path) ? keyWrites(parent) : entryWrites(parent);
}

/** Whether a write by a key, `Reflect.set(target, key, value)`, may write `bind` or any member. */
function keyWrites(call: CallExpression): boolean {
  const [target, key] = call.arguments;
  if (target === undefined || key === undefined || isSpreadElement(target) || isSpreadElement(key))
    return true;
  const names = framedKeyNames(key);
  return names === undefined || names.includes('bind');
}

/**
 * Whether a write of each entry of what it is given, `Object.assign(target, source)`, may write
 * `bind` or any member of what the code holds: of a target but one it makes there — an object or
 * an array written there, a `new` — of a source but an object written there of no spread whose
 * keys the compile reads, none `bind`.
 */
function entryWrites(call: CallExpression): boolean {
  const [target, ...sources] = call.arguments;
  if (target === undefined || isSpreadElement(target)) return true;
  const made = unwrapped(target);
  if (isObjectLiteralExpression(made) || isArrayLiteralExpression(made) || isNewExpression(made))
    return false;
  return sources.some((source) => isSpreadElement(source) || !namedEntries(source));
}

/**
 * Whether `source` is an object written there of no spread, whose keys the compile reads, none
 * `bind`.
 */
function namedEntries(source: Expression): boolean {
  const literal = unwrapped(source);
  if (!isObjectLiteralExpression(literal)) return false;
  return literal.properties.every((entry) => {
    if (isSpreadAssignment(entry)) return false;
    const name = memberName(entry.name);
    return name !== undefined && name !== 'bind';
  });
}
