import {
  type CallExpression,
  type ClassLikeDeclaration,
  type ElementAccessExpression,
  type Expression,
  type PropertyAccessExpression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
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
  type NewExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { type Answering, answersLater } from './answers.ts';
import { accessorStatements } from './array-accessor-completion.ts';
import { unwrapped } from './bounded.ts';
import { BUILT_INS } from './built-ins.ts';
import { candidatesOf } from './class-candidates.ts';
import { instanceHomeOf } from './class-instance-home.ts';
import { keyOf, ownsThis } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { executionOwner, invokedAtOnce } from './framed-array-mutations.ts';
import { literalArrayElements } from './framed-array-slots.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedArgumentPrefix, framedMemberNames, framedPossibleArguments } from './framed-keys.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { framedCallReturns, framedLocalCallable } from './framed-values.ts';
import { instanceMethods, memberMethods, superMethods } from './held-class-methods.ts';
import { definedArgument, metadataParameters, omittedArgument } from './input-bindings.ts';
import { type CallbackSite, callbackSiteOf } from './native-proto-callbacks.ts';
import { isStatic } from './write-handed-classes.ts';
import type { DeletionSite, PropertyDeletion } from './write-property-deletions.ts';

interface FormalDeletion {
  readonly deletion: PropertyDeletion;
  readonly position: number;
  readonly fallback: Expression | undefined;
}

interface DeferredDeletion {
  readonly owner: Node;
  readonly formal: FormalDeletion;
}

interface DeletingCallables {
  readonly methodNames: Set<string>;
  readonly methods: Map<Node, PropertyDeletion[]>;
  readonly formals: Map<Node, FormalDeletion[]>;
  readonly deferred: Map<Node, DeferredDeletion[]>;
  readonly returned: WeakMap<CallExpression, readonly FormalDeletion[]>;
}

interface CallDeletions {
  readonly written: PropertyDeletion[];
  readonly unread: DeletionSite[];
}

const UNREAD_ACTUALS = new WeakMap<Expression, boolean>();

type MethodMode = 'static' | 'prototype';
type MemberBodies = ReadonlyMap<string, readonly Node[]>;
const CLASS_METHODS = new WeakMap<
  ClassLikeDeclaration,
  Record<MethodMode, Map<string, readonly Node[]>>
>();
const INSTANCE_METHODS = new WeakMap<ClassLikeDeclaration | NewExpression, MemberBodies>();

/** Project written deletion receivers through visible source invocations. */
export function invokedDeletions(
  written: readonly PropertyDeletion[],
  calls: readonly CallExpression[],
): CallDeletions {
  const deleting: DeletingCallables = {
    methodNames: new Set(),
    methods: new Map(),
    formals: new Map(),
    deferred: new Map(),
    returned: new WeakMap(),
  };
  for (const deletion of written) recordDeletingCallable(deletion, deleting);
  const found: CallDeletions = { written: [], unread: [] };
  if (deleting.methods.size === 0 && deleting.formals.size === 0 && deleting.deferred.size === 0)
    return found;
  if (deleting.deferred.size > 0) indexInvokedClosures(calls, deleting);
  for (const call of calls) {
    if (!framedPossibleBranch(call)) continue;
    retainCallDeletions(call, deleting, found);
    if (deleting.deferred.size > 0) retainReturnedDeletions(call, deleting, found);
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
  const position = metadataParameters(owner).indexOf(param);
  if (position === -1 || param.dotDotDotToken !== undefined) return;
  const formal = { deletion, position, fallback: param.initializer };
  const execution = executionOwner(deletion.node);
  if (runsIn(execution, owner)) append(deleting.formals, owner, formal);
  else append(deleting.deferred, execution, { owner, formal });
  if (isMethodDeclaration(owner)) {
    const name = keyOf(owner.name);
    if (name !== undefined) deleting.methodNames.add(name);
  }
}

/** An immediate invocation may be folded into the surrounding execution by the source reader. */
function runsIn(execution: Node, owner: Node): boolean {
  return execution === owner || (invokedAtOnce(owner) && execution === executionOwner(owner));
}

/** Index potential execution edges once, then pass captured effects back to their owner. */
function indexInvokedClosures(calls: readonly CallExpression[], deleting: DeletingCallables): void {
  const callers = new Map<Node, Node[]>();
  for (const call of calls) {
    if (!framedPossibleBranch(call)) continue;
    const scope = executionOwner(call);
    const fn = framedLocalCallable(call.expression, frameDeclarationOf);
    if (fn === undefined) {
      for (const callback of possibleCallbacks(call)) append(callers, callback, scope);
    } else if (runsOnCall(fn)) {
      append(callers, fn, scope);
    }
  }
  const initiallyDeferred = [...deleting.deferred].map(
    ([fn, effects]) => [fn, [...effects]] as const,
  );
  for (const [fn, effects] of initiallyDeferred)
    for (const effect of effects) retainInvokedClosure(fn, effect, callers, deleting);
}

/** An opaque call can invoke a visible callback; known native iteration may skip it entirely. */
export function possibleCallbacks(call: CallExpression): readonly Node[] {
  const [callback] = call.arguments;
  if (callback === undefined) return [];
  const candidates = call.arguments.map((given) => framedLocalCallable(given, frameDeclarationOf));
  if (candidates.every((fn) => fn === undefined)) return [];
  const site = callbackSiteOf(callback);
  if (site === undefined)
    return candidates.filter((fn): fn is Answering => fn !== undefined && runsOnCall(fn));
  const [native] = candidates;
  return native !== undefined && runsOnCall(native) && hasNativeCallback(call, site)
    ? [native]
    : [];
}

export function runsOnCall(fn: Answering): boolean {
  return isArrowFunction(fn) || fn.asteriskToken === undefined;
}

function hasNativeCallback(call: CallExpression, site: CallbackSite): boolean {
  const elements = callbackElements(call, site);
  if (elements === undefined) return true;
  const name = frameMemberName(unwrapped(call.expression));
  return name?.startsWith('find') === true ? elements.length > 0 : elements.some(Boolean);
}

/** A seedless reduction consumes the first present slot in its iteration order. */
function callbackElements(
  call: CallExpression,
  site: CallbackSite,
): readonly (Expression | undefined)[] | undefined {
  const array = framedWrittenArray(site.receiver, true);
  const elements = array === undefined ? undefined : literalArrayElements(array);
  if (elements === undefined || !site.reducing || site.seed !== undefined) return elements;
  const rightward = frameMemberName(unwrapped(call.expression)) === 'reduceRight';
  const ordered = rightward ? elements.toReversed() : elements;
  return ordered.slice(ordered.findIndex((each) => each !== undefined) + 1);
}

/** Stop at the capture owner. A deferred wrapper itself keeps the effect until it actually runs. */
function retainInvokedClosure(
  fn: Node,
  effect: DeferredDeletion,
  callers: ReadonlyMap<Node, readonly Node[]>,
  deleting: DeletingCallables,
): void {
  const { owner, formal } = effect;
  const seen = new Set([fn]);
  const pending = [...(callers.get(fn) ?? [])];
  let active = false;
  for (let scope = pending.pop(); scope !== undefined; scope = pending.pop()) {
    if (seen.has(scope)) continue;
    seen.add(scope);
    if (runsIn(scope, owner)) {
      active = true;
    } else if (scope.pos >= owner.pos && scope.end <= owner.end) {
      append(deleting.deferred, scope, effect);
      pending.push(...(callers.get(scope) ?? []));
    }
  }
  if (active) append(deleting.formals, owner, formal);
}

/** A returned closure uses the factory's arguments, at the separate call that runs its body. */
function retainReturnedDeletions(
  call: CallExpression,
  deleting: DeletingCallables,
  found: CallDeletions,
): void {
  const creation = constantOrigin(call.expression);
  if (creation === undefined || !isCallExpression(creation)) return;
  const formals = deleting.returned.get(creation) ?? returnedFormals(creation, deleting);
  deleting.returned.set(creation, formals);
  if (formals.length > 0) retainActualDeletions(creation, formals, found, call);
}

function returnedFormals(
  creation: CallExpression,
  deleting: DeletingCallables,
): readonly FormalDeletion[] {
  const owner = framedLocalCallable(creation.expression, frameDeclarationOf);
  if (owner === undefined) return [];
  const formals = new Set<FormalDeletion>();
  const returns = framedCallReturns(creation, frameDeclarationOf) ?? [];
  for (const returned of returns) {
    const fn = framedLocalCallable(returned, frameDeclarationOf);
    if (fn === undefined || (!isArrowFunction(fn) && fn.asteriskToken !== undefined)) continue;
    const effects = deleting.deferred.get(fn) ?? [];
    for (const effect of effects) if (effect.owner === owner) formals.add(effect.formal);
  }
  return [...formals];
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
  retainCallbackDeletions(call, deleting, found);
  const target = unwrapped(call.expression);
  const callees =
    isPropertyAccessExpression(target) || isElementAccessExpression(target)
      ? memberDeletions(target, call, deleting, found.written)
      : localCallees(target, deleting);
  const formals = callees.flatMap((fn) => deleting.formals.get(fn) ?? []);
  if (formals.length > 0) retainActualDeletions(call, formals, found);
}

/** A native iterator invokes its local callback with a receiver element at the outer call site. */
function retainCallbackDeletions(
  call: CallExpression,
  deleting: DeletingCallables,
  found: CallDeletions,
): void {
  const callback = call.arguments[0];
  if (callback === undefined || deleting.formals.size === 0) return;
  const fn = framedLocalCallable(callback, frameDeclarationOf);
  if (fn === undefined) return;
  const formals = deleting.formals.get(fn);
  if (formals === undefined) return;
  const site = callbackSiteOf(callback);
  if (site === undefined) return;
  const elements = callbackElements(call, site);
  const defaults = callbackDefaultPrefix(fn, site);
  for (const { position, deletion } of formals) {
    if (position !== site.element || outsideCallbackDefaults(defaults, deletion.node)) continue;
    const use = { names: deletion.names, node: call };
    retainElementDeletions(elements, use, found);
  }
}

/** Calling a generator evaluates its omitted parameter defaults, but does not start its body. */
function callbackDefaultPrefix(
  fn: Answering,
  site: CallbackSite,
): readonly Expression[] | undefined {
  if (runsOnCall(fn)) return undefined;
  const reducerArguments = 4;
  const elementArguments = 3;
  const supplied = site.reducing ? reducerArguments : elementArguments;
  const parameters = metadataParameters(fn).slice(supplied);
  const defaults: Expression[] = [];
  for (const { initializer } of parameters) {
    if (initializer === undefined) continue;
    if (defaultPrefix(initializer, defaults)) break;
  }
  return defaults;
}

/** Comma operands run from left to right, and an abrupt operand skips the remaining defaults. */
function defaultPrefix(initializer: Expression, effects: Expression[]): boolean {
  const pending = [initializer];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const value = unwrapped(each);
    if (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken) {
      pending.push(value.right, value.left);
      continue;
    }
    effects.push(each);
    if (defaultAlwaysThrows(value)) return true;
  }
  return false;
}

function outsideCallbackDefaults(defaults: readonly Expression[] | undefined, node: Node): boolean {
  return (
    defaults?.every((initializer) => node.pos < initializer.pos || node.end > initializer.end) ===
    true
  );
}

/** A source-known synchronous throw prevents evaluation of the following defaults. */
function defaultAlwaysThrows(call: Expression): boolean {
  if (!isCallExpression(call) || call.questionDotToken !== undefined) return false;
  const fn = framedLocalCallable(call.expression, frameDeclarationOf);
  if (fn?.body === undefined || answersLater(fn) || !isBlock(fn.body)) return false;
  const { normal, returns, throws } = accessorStatements(fn.body.statements, true);
  return throws && !normal && !returns;
}

function retainElementDeletions(
  elements: readonly (Expression | undefined)[] | undefined,
  use: DeletionSite,
  found: CallDeletions,
): void {
  if (elements === undefined) {
    found.unread.push(use);
    return;
  }
  for (const receiver of elements) {
    if (receiver === undefined) continue;
    found.written.push({ ...use, receiver });
    if (unreadActual(receiver)) found.unread.push(use);
  }
}

function memberDeletions(
  target: PropertyAccessExpression | ElementAccessExpression,
  call: CallExpression,
  deleting: DeletingCallables,
  found: PropertyDeletion[],
): readonly Node[] {
  const names = framedMemberNames(target)?.filter((name) => deleting.methodNames.has(name));
  if (names === undefined || names.length === 0) return [];
  const callees = methodCallees(target.expression, names);
  for (const fn of callees) {
    const sites = deleting.methods.get(fn) ?? [];
    for (const site of sites) found.push({ ...site, node: call, receiver: target.expression });
  }
  return callees;
}

function methodCallees(receiver: Expression, names: readonly string[]): readonly Node[] {
  const found = new Set<Node>();
  const candidates = candidatesOf(receiver).values;
  for (const candidate of candidates)
    for (const fn of receiverCallees(candidate, names)) found.add(fn);
  return [...found];
}

function receiverCallees(value: Node, names: readonly string[]): readonly Node[] {
  if (isClassDeclaration(value) || isClassExpression(value))
    return staticOrPrototypeMethods(value, names, 'static');
  if (!isExpression(value)) return [];
  const receiver = unwrapped(value);
  if (receiver.kind === SyntaxKind.ThisKeyword || receiver.kind === SyntaxKind.SuperKeyword)
    return lexicalCallees(receiver, names);
  if (isNewExpression(receiver)) return instanceCallees(receiver, names);
  if (
    (isPropertyAccessExpression(receiver) || isElementAccessExpression(receiver)) &&
    frameMemberName(receiver) === 'prototype'
  )
    return prototypeCallees(receiver.expression, names);
  return [];
}

function lexicalCallees(receiver: Expression, names: readonly string[]): readonly Node[] {
  const home = instanceHomeOf(receiver);
  if (home === undefined) return [];
  return receiver.kind === SyntaxKind.SuperKeyword
    ? names.flatMap((name) => superMethods(receiver, name))
    : instanceCallees(home.owner, names);
}

/** Reuse source instance selection, including own fields and known constructor replacements. */
function instanceCallees(
  receiver: ClassLikeDeclaration | NewExpression,
  names: readonly string[],
): readonly Node[] {
  let methods = INSTANCE_METHODS.get(receiver);
  if (methods === undefined) {
    methods = isNewExpression(receiver)
      ? instanceMethods(receiver)
      : memberMethods(receiver, false);
    if (methods === undefined) return [];
    INSTANCE_METHODS.set(receiver, methods);
  }
  return names.flatMap((name) => methods.get(name) ?? []);
}

function prototypeCallees(receiver: Expression, names: readonly string[]): readonly Node[] {
  return candidatesOf(receiver).values.flatMap((owner) => {
    if (!isClassDeclaration(owner) && !isClassExpression(owner)) return [];
    return staticOrPrototypeMethods(owner, names, 'prototype');
  });
}

/** A prototype call bypasses instance fields, while calls on the class itself select statics. */
function staticOrPrototypeMethods(
  owner: ClassLikeDeclaration,
  names: readonly string[],
  mode: MethodMode,
): readonly Node[] {
  const lookedUp = CLASS_METHODS.get(owner) ?? {
    static: new Map<string, readonly Node[]>(),
    prototype: new Map<string, readonly Node[]>(),
  };
  CLASS_METHODS.set(owner, lookedUp);
  const methods = lookedUp[mode];
  const prefix = mode === 'prototype' ? ['prototype'] : [];
  return names.flatMap((name) => {
    const sources = methods.get(name) ?? functionNodes(owner, [...prefix, name]);
    methods.set(name, sources);
    return sources;
  });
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
  observed = call,
): void {
  let limit = 0;
  for (const { position } of formals) limit = Math.max(limit, position + 1);
  const prefix = framedArgumentPrefix(call, call.arguments, limit);
  const possible = framedPossibleArguments(prefix);
  for (const { deletion, position, fallback } of formals) {
    const fixed = prefix.values[position];
    const site = { node: observed, names: deletion.names };
    const receivers = actualReceivers(fixed, possible, fallback);
    for (const receiver of receivers) found.written.push({ ...site, receiver });
    if ((fixed === undefined && prefix.unknown) || receivers.some((each) => unreadActual(each)))
      found.unread.push(site);
  }
}

const NO_BINDINGS: Parameters<typeof definedArgument>[1] = new Map();

function actualReceivers(
  fixed: Expression | undefined,
  possible: readonly Expression[],
  fallback: Expression | undefined,
): readonly Expression[] {
  if (fixed === undefined) return fallback === undefined ? possible : [...possible, fallback];
  const receivers = new Set<Expression>();
  const seen = new Set<Expression>();
  const pending = [fixed];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const source = constantOrigin(each) ?? unwrapped(each);
    if (seen.has(source)) continue;
    seen.add(source);
    if (isConditionalExpression(source)) {
      pending.push(...(framedSourceValues(source) ?? []));
      continue;
    }
    const absent = isOmittedExpression(source) || omittedArgument(source, NO_BINDINGS);
    if (!absent) receivers.add(each);
    if (fallback !== undefined && (absent || !definedArgument(source, NO_BINDINGS)))
      receivers.add(fallback);
  }
  return [...receivers];
}

/** Unread actuals can refer to any matching configurable property in the source module. */
export function unreadActual(value: Expression): boolean {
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
