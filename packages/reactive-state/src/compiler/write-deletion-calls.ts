import {
  type CallExpression,
  type ClassLikeDeclaration,
  type ElementAccessExpression,
  type Expression,
  type PropertyAccessExpression,
  isArrayLiteralExpression,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLikeDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  type MethodDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { BUILT_INS } from './built-ins.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf, ownsThis } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedArgumentPrefix, framedMemberNames, framedPossibleArguments } from './framed-keys.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedLocalCallable } from './framed-values.ts';
import { isStatic } from './write-handed-classes.ts';
import type { DeletionSite, PropertyDeletion } from './write-property-deletions.ts';

interface FormalDeletion {
  readonly deletion: PropertyDeletion;
  readonly position: number;
}

interface DeletingCallables {
  readonly methodNames: Set<string>;
  readonly methods: Map<Node, PropertyDeletion[]>;
  readonly lookedUp: WeakMap<ClassLikeDeclaration, Map<string, readonly Node[]>>;
  readonly formals: Map<Node, FormalDeletion[]>;
}

interface CallDeletions {
  readonly written: PropertyDeletion[];
  readonly unread: DeletionSite[];
}

const UNREAD_ACTUALS = new WeakMap<Expression, boolean>();

/** Project written deletion receivers through visible source invocations. */
export function invokedDeletions(
  written: readonly PropertyDeletion[],
  calls: readonly CallExpression[],
): CallDeletions {
  const deleting: DeletingCallables = {
    methodNames: new Set(),
    methods: new Map(),
    lookedUp: new WeakMap(),
    formals: new Map(),
  };
  for (const deletion of written) recordDeletingCallable(deletion, deleting);
  const found: CallDeletions = { written: [], unread: [] };
  if (deleting.methods.size === 0 && deleting.formals.size === 0) return found;
  for (const call of calls) {
    if (!framedPossibleBranch(call)) continue;
    retainCallDeletions(call, deleting, found);
  }
  return found;
}

function recordDeletingCallable(deletion: PropertyDeletion, deleting: DeletingCallables): void {
  const receiver = unwrapped(deletion.receiver);
  if (receiver.kind === SyntaxKind.ThisKeyword) {
    const method = staticThisMethod(receiver);
    const name = keyOf(method?.name);
    if (method !== undefined && name !== undefined) {
      deleting.methodNames.add(name);
      append(deleting.methods, method, deletion);
    }
    return;
  }
  if (!isIdentifier(receiver)) return;
  const param = frameDeclarationOf(receiver);
  if (param === undefined || !isParameterDeclaration(param) || !isIdentifier(param.name)) return;
  const owner = param.parent;
  if (!isFunctionLikeDeclaration(owner)) return;
  const position = owner.parameters.indexOf(param);
  if (position === -1 || param.dotDotDotToken !== undefined) return;
  append(deleting.formals, owner, { deletion, position });
  if (isMethodDeclaration(owner)) {
    const name = keyOf(owner.name);
    if (name !== undefined) deleting.methodNames.add(name);
  }
}

/** A static method's lexical `this` is supplied by the member call, including inherited calls. */
function staticThisMethod(value: Expression): MethodDeclaration | undefined {
  for (let at: Node = value.parent; !isSourceFile(at); at = at.parent) {
    if (!ownsThis(at)) continue;
    return isMethodDeclaration(at) && isStatic(at) ? at : undefined;
  }
  return undefined;
}

/** Unknown callees do not establish a source invocation or introduce new receiver identities. */
function retainCallDeletions(
  call: CallExpression,
  deleting: DeletingCallables,
  found: CallDeletions,
): void {
  const target = unwrapped(call.expression);
  const callees =
    isPropertyAccessExpression(target) || isElementAccessExpression(target)
      ? memberDeletions(target, call, deleting, found.written)
      : localCallees(target, deleting);
  const formals = callees.flatMap((fn) => deleting.formals.get(fn) ?? []);
  if (formals.length > 0) retainActualDeletions(call, formals, found);
}

function memberDeletions(
  target: PropertyAccessExpression | ElementAccessExpression,
  call: CallExpression,
  deleting: DeletingCallables,
  found: PropertyDeletion[],
): readonly Node[] {
  const names = framedMemberNames(target)?.filter((name) => deleting.methodNames.has(name));
  if (names === undefined || names.length === 0) return [];
  const callees = methodCallees(target.expression, names, deleting.lookedUp);
  for (const fn of callees) {
    const sites = deleting.methods.get(fn) ?? [];
    for (const site of sites) found.push({ ...site, node: call, receiver: target.expression });
  }
  return callees;
}

/** Reuse static dispatch for repeated calls of the same class and key. */
function methodCallees(
  receiver: Expression,
  names: readonly string[],
  cached: DeletingCallables['lookedUp'],
): readonly Node[] {
  const callees = new Set<Node>();
  const candidates = candidatesOf(receiver).values;
  for (const owner of candidates) {
    if (!isClassDeclaration(owner) && !isClassExpression(owner)) continue;
    const methods = cached.get(owner) ?? new Map<string, readonly Node[]>();
    for (const name of names) {
      const sources = methods.get(name) ?? functionNodes(owner, [name]);
      methods.set(name, sources);
      for (const fn of sources) callees.add(fn);
    }
    cached.set(owner, methods);
  }
  return [...callees];
}

function localCallees(target: Expression, deleting: DeletingCallables): readonly Node[] {
  if (deleting.formals.size === 0) return [];
  const callable = framedLocalCallable(target, frameDeclarationOf);
  return callable === undefined ? [] : [callable];
}

function retainActualDeletions(
  call: CallExpression,
  formals: readonly FormalDeletion[],
  found: CallDeletions,
): void {
  let limit = 0;
  for (const { position } of formals) limit = Math.max(limit, position + 1);
  const prefix = framedArgumentPrefix(call, call.arguments, limit);
  const possible = framedPossibleArguments(prefix);
  for (const { deletion, position } of formals) {
    const fixed = prefix.values[position];
    const site = { node: call, names: deletion.names };
    const receivers = fixed === undefined ? possible : [fixed];
    for (const receiver of receivers) found.written.push({ ...site, receiver });
    if ((fixed === undefined && prefix.unknown) || receivers.some((each) => unreadActual(each)))
      found.unread.push(site);
  }
}

/** Unread actuals can refer to any matching configurable property in the source module. */
function unreadActual(value: Expression): boolean {
  const cached = UNREAD_ACTUALS.get(value);
  if (cached !== undefined) return cached;
  const { values, unresolved } = candidatesOf(value);
  const unread = unresolved || values.length === 0 || values.some((each) => !knownReceiver(each));
  UNREAD_ACTUALS.set(value, unread);
  return unread;
}

function knownReceiver(value: Node): boolean {
  if (isClassDeclaration(value) || isFunctionDeclaration(value)) return true;
  if (!isExpression(value)) return false;
  const at = unwrapped(value);
  if (writtenIdentity(at) || framedQuietPrimitive(at)) return true;
  if (isCallExpression(at))
    return globalPathOf(unwrapped(at.expression))?.join('.') === 'Reflect.construct';
  const [name, member] = globalPathOf(at) ?? [];
  return name !== undefined && member === undefined && BUILT_INS.has(name);
}

function writtenIdentity(value: Expression): boolean {
  return (
    isClassExpression(value) ||
    isFunctionExpression(value) ||
    isArrowFunction(value) ||
    isObjectLiteralExpression(value) ||
    isArrayLiteralExpression(value) ||
    isOmittedExpression(value) ||
    isNewExpression(value)
  );
}

function append<T>(index: Map<Node, T[]>, owner: Node, value: T): void {
  const each = index.get(owner) ?? [];
  each.push(value);
  index.set(owner, each);
}
