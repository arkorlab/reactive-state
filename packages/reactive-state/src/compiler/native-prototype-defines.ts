import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  type Node,
  type ObjectLiteralElementLike,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { constantKey } from './framed-bindings.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { memberName } from './write-member-names.ts';

/**
 * Whether a native call that defines or assigns members on a prototype it is given first
 * (`Object.defineProperty`, `Object.defineProperties`, `Reflect.defineProperty`, `Reflect.set`,
 * `Object.assign`) writes only names the compile reads without installing a setter or running a
 * receiver-reading getter (`native-prototype-writes.ts`).
 */

/** What a module's code does to what values inherit (`native-prototype-writes.ts`). */
export interface PrototypeScan {
  reaches: boolean;
  names: Set<string> | undefined;
}

/** The keys that reach what a value inherits, or define on what has them a key of a name given. */
const REACHING: ReadonlySet<string> = new Set([
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  '__proto__',
]);

/** The natives that define or set a member on what they are given first. */
const DEFINERS: ReadonlySet<string> = new Set([
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Reflect.defineProperty',
  'Reflect.set',
]);

/** The fields of a property descriptor that install no accessor and hold no value of their own. */
const FLAGS: ReadonlySet<string> = new Set(['configurable', 'enumerable', 'writable']);

/** What a bigint index's key spells: digits a sign may lead; a number's spells as `Number` does. */
const DIGITS = /^-?\d+$/u;

/** Target, property key, and value or descriptor — without a fourth receiver argument. */
const MAX_DEFINE_ARGS = 3;

/**
 * Whether `key` may name what a number or a bigint selects: what `Number` spells of it, or digits
 * a sign may lead — a bigint's spelling, `'1000000000000000000000'`, which `Number` spells apart.
 */
export function numericName(key: string): boolean {
  return String(Number(key)) === key || DIGITS.test(key);
}

/**
 * Judges a call whose first argument is a prototype (`define.call`), recording readable written
 * names in `scan` and reporting whether an array-inherited prototype's slot may be written.
 */
export function definedHandedOn(
  define: {
    readonly call: CallExpression;
    readonly native: string | undefined;
    readonly inherited: boolean;
  },
  scan: PrototypeScan,
): boolean {
  const keys = definedKeys(define.call, define.native);
  if (keys === undefined) {
    scan.names = undefined;
    return !define.inherited;
  }
  for (const key of keys) scan.names?.add(key);
  return !define.inherited && keys.some((key) => numericName(key));
}

/** The property names `call` safely defines or sets on its first argument; none if unreadable. */
function definedKeys(
  call: CallExpression,
  native: string | undefined,
): readonly string[] | undefined {
  if (native === undefined || !DEFINERS.has(native)) return undefined;
  if (call.arguments.some((each) => isSpreadElement(each))) return undefined;
  if (native === 'Object.assign') return assignedKeys(call.arguments.slice(1));
  if (native === 'Object.defineProperties') return describedObjectKeys(call.arguments);
  if (call.arguments.length > MAX_DEFINE_ARGS) return undefined;
  const [, key, value] = call.arguments;
  const name = key === undefined ? undefined : constantKey(key);
  if (name === undefined || value === undefined || REACHING.has(name)) return undefined;
  if (native === 'Reflect.set') return [name];
  return readableDescriptor(unwrapped(value)) ? [name] : undefined;
}

/** The property names an `Object.defineProperties` descriptor map safely defines. */
function describedObjectKeys(args: readonly Expression[]): readonly string[] | undefined {
  if (args.length !== 2) return undefined;
  const second = args[1];
  const object = second === undefined ? undefined : unwrapped(second);
  if (object === undefined || !isObjectLiteralExpression(object)) return undefined;
  const keys: string[] = [];
  for (const property of object.properties) {
    const name = fieldName(property);
    if (
      name === undefined ||
      REACHING.has(name) ||
      !isPropertyAssignment(property) ||
      !readableDescriptor(unwrapped(property.initializer))
    ) {
      return undefined;
    }
    keys.push(name);
  }
  return keys;
}

/** The property names `Object.assign` safely copies from literal source objects. */
function assignedKeys(sources: readonly Expression[]): readonly string[] | undefined {
  const keys: string[] = [];
  for (const source of sources) {
    const object = unwrapped(source);
    if (!isObjectLiteralExpression(object)) return undefined;
    for (const property of object.properties) {
      const name = fieldName(property);
      if (name === undefined || REACHING.has(name) || !readableField(property)) {
        return undefined;
      }
      keys.push(name);
    }
  }
  return keys;
}

/** Whether `descriptor` is an object literal with no setter and no `this`-reading getter. */
function readableDescriptor(descriptor: Expression): boolean {
  return (
    isObjectLiteralExpression(descriptor) &&
    descriptor.properties.every((property) => readableDescriptorField(property))
  );
}

/** Whether one field of a descriptor literal is a safe flag, `value`, or receiver-free `get`. */
function readableDescriptorField(property: ObjectLiteralElementLike): boolean {
  const field = fieldName(property);
  if (field === undefined || field === 'set') return false;
  if (FLAGS.has(field)) return readableField(property);
  if (field === 'get') return readableGetter(property);
  return field === 'value' && readableField(property);
}

/** The name a literal field is written by; none for a spread or a computed unread key. */
function fieldName(property: ObjectLiteralElementLike): string | undefined {
  return isSpreadAssignment(property) ? undefined : memberName(property.name);
}

/** Whether a literal field supplies a value without running a setter or receiver-reading getter. */
function readableField(property: ObjectLiteralElementLike): boolean {
  if (
    isPropertyAssignment(property) ||
    isShorthandPropertyAssignment(property) ||
    isMethodDeclaration(property)
  ) {
    return true;
  }
  return isGetAccessorDeclaration(property) && !readsThis(property);
}

/** Whether a `get` descriptor entry is a function or accessor that reads no `this` or `arguments`. */
function readableGetter(property: ObjectLiteralElementLike): boolean {
  if (isGetAccessorDeclaration(property) || isMethodDeclaration(property)) {
    return !readsThis(property);
  }
  if (!isPropertyAssignment(property)) return false;
  const value = unwrapped(property.initializer);
  return (isFunctionExpression(value) || isArrowFunction(value)) && !readsThis(value);
}

/** Whether a function's own body reads `this` or `arguments`. */
export function readsThis(fn: Node): boolean {
  const pending: Node[] = [];
  fn.forEachChild((child) => {
    if (!isComputedPropertyName(child)) pending.push(child);
  });
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (node.kind === SyntaxKind.ThisKeyword) return true;
    if (isIdentifier(node) && node.text === 'arguments' && readsBinding(node)) return true;
    receiverChildren(node, pending);
  }
  return false;
}

/** A nested class evaluates its base and keys in the outer scope, then binds a receiver of its own. */
function receiverChildren(node: Node, pending: Node[]): void {
  if (isClassDeclaration(node) || isClassExpression(node)) {
    evaluatedBases(node, pending);
    for (const member of node.members) computedName(member, pending);
    return;
  }
  if (isFunctionDeclaration(node) || isFunctionExpression(node) || isConstructorDeclaration(node))
    return;
  if (
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node)
  ) {
    computedName(node, pending);
    return;
  }
  node.forEachChild((child) => {
    pending.push(child);
  });
}

/** Only the class's `extends` expressions run in its enclosing scope. */
function evaluatedBases(node: ClassLikeDeclaration, pending: Node[]): void {
  const heritage = node.heritageClauses?.find(
    (clause) => clause.token === SyntaxKind.ExtendsKeyword,
  );
  if (heritage === undefined) return;
  for (const base of heritage.types) {
    if (isExpressionWithTypeArguments(base)) pending.push(base.expression);
  }
}

/** A method or field's computed name is evaluated before its own receiver is established. */
function computedName(node: Node, pending: Node[]): void {
  node.forEachChild((child) => {
    if (isComputedPropertyName(child)) pending.push(child.expression);
  });
}
