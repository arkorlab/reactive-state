import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isSourceFile,
  type MethodDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedMemberNames } from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedLocalCallable } from './framed-values.ts';
import { memberMethods } from './held-class-methods.ts';
import { immediateBody } from './immediate-body.ts';
import { borrowedMethodReader } from './write-borrowed-methods.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { staticOrPrototypeMethods } from './write-deletion-calls.ts';
import { isStatic } from './write-handed-classes.ts';
import { helperAt } from './write-instance-helper-inputs.ts';
import { type MemberGiven, staticMethodWrites } from './write-members.ts';
import { observedCallSites } from './write-observed-call-sites.ts';
import { type DeletionOrder, statementSequencePoint } from './write-property-deletions.ts';
import { staticWriteInputs } from './write-static-inputs.ts';
import { staticOwner, staticThisMethod } from './write-statics.ts';

type Key = string | undefined;

export interface CalledStaticWrite {
  readonly write: MemberGiven;
  readonly sites: readonly { readonly node: Node; readonly order: DeletionOrder }[];
}

type ClassWrites = Map<Key, CalledStaticWrite[]>;
type FileWrites = ReadonlyMap<ClassLikeDeclaration, ClassWrites>;
interface MethodIndex {
  readonly names: ReadonlySet<string>;
  readonly active: ReadonlyMap<MethodDeclaration, readonly MemberGiven[]>;
  readonly nested: ReadonlyMap<MethodDeclaration, readonly CallExpression[]>;
  readonly relative: WeakMap<ClassLikeDeclaration, WeakMap<MethodDeclaration, StaticCallResolver>>;
  readonly unresolved: WeakMap<ClassLikeDeclaration, readonly MethodDeclaration[]>;
}

interface StaticReceiver {
  readonly owner: ClassLikeDeclaration;
  readonly lookup: ClassLikeDeclaration;
}

type StaticReceivers = (value: Expression | undefined) => readonly StaticReceiver[];

interface StaticInvocation {
  readonly owner: ClassLikeDeclaration | undefined;
  readonly methods: readonly Node[];
  readonly inputs: ConstructorInputs;
}

interface StaticCallResolver {
  readonly receivers: StaticReceivers;
  readonly borrowed: ReturnType<typeof borrowedMethodReader<Node>>;
}
const CALLS = new WeakMap<SourceFile, FileWrites>();

/** A static method's writes belong to the class that supplied its receiver. */
export function calledStaticWrites(
  owner: ClassLikeDeclaration,
): ReadonlyMap<Key, readonly CalledStaticWrite[]> | undefined {
  const file = owner.getSourceFile();
  const indexed = CALLS.get(file) ?? collectWrites(file);
  CALLS.set(file, indexed);
  return indexed.get(owner);
}

function collectWrites(file: SourceFile): FileWrites {
  const { calls, methods } = staticMethodWrites(file);
  const found = new Map<ClassLikeDeclaration, ClassWrites>();
  if (methods.size === 0) return found;
  const active = new Map<MethodDeclaration, readonly MemberGiven[]>();
  const prefixes = new Map<MethodDeclaration, ReadonlySet<Node>>();
  const names = new Set<string>();
  for (const [method, writes] of methods) {
    const name = keyOf(method.name);
    const prefix = methodPrefix(method, prefixes);
    if (name === undefined || prefix === undefined) continue;
    const reached = writes.filter(({ value, writtenAt, definedAt }) =>
      inPrefix(writtenAt ?? definedAt ?? value, prefix),
    );
    if (reached.length === 0) continue;
    names.add(name);
    active.set(method, reached);
  }
  if (active.size === 0) return found;
  const { top, nested } = callLocations(calls, prefixes);
  for (const method of nested.keys()) {
    const name = keyOf(method.name);
    if (name === undefined) continue;
    names.add(name);
    if (!active.has(method)) active.set(method, []);
  }
  const indexed: MethodIndex = {
    names,
    active,
    nested,
    relative: new WeakMap(),
    unresolved: new WeakMap(),
  };
  const resolver = staticCallResolver(indexed, staticReceivers);
  for (const call of top) indexCall(call, indexed, resolver, found);
  return found;
}

/** A method's synchronous call sites must be reached from an invocation of that method. */
function callLocations(
  calls: readonly CallExpression[],
  prefixes: Map<MethodDeclaration, ReadonlySet<Node>>,
): {
  top: readonly CallExpression[];
  nested: ReadonlyMap<MethodDeclaration, readonly CallExpression[]>;
} {
  const top: CallExpression[] = [];
  const nested = new Map<MethodDeclaration, CallExpression[]>();
  for (const call of calls) {
    const method = enclosingStaticMethod(call);
    if (method === undefined) {
      top.push(call);
      continue;
    }
    const prefix = methodPrefix(method, prefixes);
    if (prefix === undefined || method.body === undefined || !framedPossibleBranch(call)) continue;
    const reached = observedCallSites(call, method.body).some(
      (site) => executionOwner(site) === method && inPrefix(site, prefix),
    );
    if (!reached) continue;
    const found = nested.get(method) ?? [];
    found.push(call);
    nested.set(method, found);
  }
  return { top, nested };
}

function enclosingStaticMethod(call: CallExpression): MethodDeclaration | undefined {
  let scope = executionOwner(call);
  while (isArrowFunction(scope) || isFunctionDeclaration(scope) || isFunctionExpression(scope))
    scope = executionOwner(scope);
  return isMethodDeclaration(scope) && isStatic(scope) ? scope : undefined;
}

function methodPrefix(
  method: MethodDeclaration,
  known: Map<MethodDeclaration, ReadonlySet<Node>>,
): ReadonlySet<Node> | undefined {
  if (method.body === undefined || method.asteriskToken !== undefined) return undefined;
  const prefix = known.get(method) ?? new Set(immediateBody(method.body, 'possible'));
  known.set(method, prefix);
  return prefix;
}

function inPrefix(node: Node, prefix: ReadonlySet<Node>): boolean {
  for (let at = node; !isSourceFile(at); at = at.parent) if (prefix.has(at)) return true;
  return false;
}

function indexCall(
  call: CallExpression,
  indexed: MethodIndex,
  resolver: StaticCallResolver,
  found: Map<ClassLikeDeclaration, ClassWrites>,
): void {
  const pending = staticInvocations(call, indexed, resolver).flatMap((invocation) =>
    workAt(call, invocation),
  );
  const expanded = new Map<ClassLikeDeclaration | undefined, Set<MethodDeclaration>>();
  for (let work = pending.pop(); work !== undefined; work = pending.pop()) {
    const { owner, method } = work;
    appendInvocationWrites(call, work, indexed, found);
    const seen = expanded.get(owner) ?? new Set<MethodDeclaration>();
    if (seen.has(method)) continue;
    expanded.set(owner, seen.add(method));
    const nested = indexed.nested.get(method);
    if (nested === undefined) continue;
    const relative = owner === undefined ? resolver : relativeResolver(indexed, owner, method);
    for (const site of nested)
      for (const invocation of staticInvocations(site, indexed, relative))
        pending.push(...workAt(site, invocation));
  }
}

interface StaticWork {
  readonly call: CallExpression;
  readonly owner: ClassLikeDeclaration | undefined;
  readonly method: MethodDeclaration;
  readonly inputs: ConstructorInputs;
}

function workAt(call: CallExpression, invocation: StaticInvocation): readonly StaticWork[] {
  const { owner, inputs } = invocation;
  return invocation.methods.flatMap((method) =>
    isMethodDeclaration(method) ? [{ call, owner, method, inputs }] : [],
  );
}

function relativeResolver(
  indexed: MethodIndex,
  owner: ClassLikeDeclaration,
  method: MethodDeclaration,
): StaticCallResolver {
  const cached =
    indexed.relative.get(owner) ?? new WeakMap<MethodDeclaration, StaticCallResolver>();
  const resolver =
    cached.get(method) ??
    staticCallResolver(indexed, (value) => {
      const receiver = value === undefined ? undefined : unwrapped(value);
      return receiver?.kind === SyntaxKind.ThisKeyword && staticThisMethod(receiver) === method
        ? [{ owner, lookup: owner }]
        : staticReceivers(value);
    });
  indexed.relative.set(owner, cached.set(method, resolver));
  return resolver;
}

function staticCallResolver(indexed: MethodIndex, receivers: StaticReceivers): StaticCallResolver {
  const borrowed = borrowedMethodReader((source) =>
    selectedStaticMethods(source, indexed, receivers).flatMap(({ methods }) => methods),
  );
  return { receivers, borrowed };
}

function staticInvocations(
  call: CallExpression,
  indexed: MethodIndex,
  { receivers, borrowed }: StaticCallResolver,
): readonly StaticInvocation[] {
  if (!framedPossibleBranch(call)) return [];
  const target = unwrapped(call.expression);
  const direct = selectedStaticMethods(target, indexed, receivers);
  if (direct.length > 0) {
    const inputs = writtenInputs(call);
    return direct.map((selected) => ({ ...selected, inputs }));
  }
  const wrapped = borrowed(call, target);
  if (wrapped === undefined) return escapedStaticInvocation(call, target, indexed, receivers);
  const invocation = { methods: wrapped.selected, inputs: wrapped.inputs };
  const actual = receivers(wrapped.receiver);
  // A detached method can still call another class explicitly, even without any class as this.
  if (actual.length === 0) return [{ ...invocation, owner: undefined }];
  return actual.map(({ owner }) => ({ ...invocation, owner }));
}

/** An opaque caller may invoke a method handed to it, without a known class receiver. */
function escapedStaticInvocation(
  call: CallExpression,
  target: Expression,
  indexed: MethodIndex,
  receivers: StaticReceivers,
): readonly StaticInvocation[] {
  if (
    call.arguments.length === 0 ||
    globalPathOf(target)?.join('.') === 'Reflect.apply' ||
    framedLocalCallable(target, frameDeclarationOf) !== undefined
  )
    return [];
  const methods = new Set<Node>();
  for (const argument of call.arguments) {
    const candidates = selectedStaticMethods(constantOrigin(argument), indexed, receivers);
    for (const selected of candidates) {
      for (const method of selected.methods) methods.add(method);
    }
  }
  if (methods.size === 0) return [];
  return [
    { owner: undefined, methods: [...methods], inputs: { site: call, given: [], unknownFrom: 0 } },
  ];
}

function selectedStaticMethods(
  target: Expression | undefined,
  indexed: MethodIndex,
  receivers: StaticReceivers,
): readonly Omit<StaticInvocation, 'inputs'>[] {
  if (
    target === undefined ||
    (!isPropertyAccessExpression(target) && !isElementAccessExpression(target))
  )
    return [];
  const keys = framedMemberNames(target)?.filter((key) => indexed.names.has(key));
  if (keys?.length === 0) return [];
  const selected: Omit<StaticInvocation, 'inputs'>[] = [];
  for (const { lookup, owner } of receivers(target.expression)) {
    const methods =
      keys === undefined
        ? unresolvedCallees(lookup, indexed)
        : staticOrPrototypeMethods(lookup, keys, 'static');
    if (methods.length > 0) selected.push({ owner, methods });
  }
  return selected;
}

function staticReceivers(target: Expression | undefined): readonly StaticReceiver[] {
  if (target === undefined) return [];
  const receiver = unwrapped(target);
  const lexical = receiver.kind === SyntaxKind.ThisKeyword ? staticOwner(receiver) : undefined;
  const candidates = lexical === undefined ? candidatesOf(receiver).values : [lexical];
  const result: StaticReceiver[] = [];
  for (const owner of candidates) {
    if (isClassDeclaration(owner) || isClassExpression(owner))
      result.push({ owner, lookup: owner });
  }
  return result;
}

function appendInvocationWrites(
  root: CallExpression,
  { owner, method, call, inputs }: StaticWork,
  { active }: MethodIndex,
  found: Map<ClassLikeDeclaration, ClassWrites>,
): void {
  if (owner === undefined) return;
  const writes = instantiatedWrites(method, { call, inputs }, active);
  if (writes.length === 0) return;
  const sites = observedCallSites(root, owner).map((node) => {
    const order = statementSequencePoint(node) ?? null;
    return { node, order };
  });
  if (sites.length === 0) return;
  const fields = found.get(owner) ?? new Map<Key, CalledStaticWrite[]>();
  for (const write of writes) {
    const key = write.path[0];
    const values = fields.get(key) ?? [];
    values.push({ write, sites });
    fields.set(key, values);
  }
  found.set(owner, fields);
}

/** An unread call key can select public methods on this receiver, not other classes' methods. */
function unresolvedCallees(
  owner: ClassLikeDeclaration,
  { active, unresolved }: MethodIndex,
): readonly MethodDeclaration[] {
  const known = unresolved.get(owner);
  if (known !== undefined) return known;
  const methods = new Set<MethodDeclaration>();
  const visible = memberMethods(owner, true);
  for (const declarations of visible.values()) {
    for (const member of declarations) {
      if (isMethodDeclaration(member) && !isPrivateIdentifier(member.name) && active.has(member))
        methods.add(member);
    }
  }
  const found = [...methods];
  unresolved.set(owner, found);
  return found;
}

/** A direct method formal takes the input from this invocation, with the shared default proof. */
function instantiatedWrites(
  fn: Node,
  { call, inputs }: { readonly call: CallExpression; readonly inputs: ConstructorInputs },
  active: ReadonlyMap<MethodDeclaration, readonly MemberGiven[]>,
): readonly MemberGiven[] {
  if (!isMethodDeclaration(fn)) return [];
  const writes = active.get(fn) ?? [];
  if (writes.length === 0) return writes;
  if (fn.parameters.length === 0) return writes.flatMap((write) => staticWriteInputs(write));
  const invocation = { inputs, foreignThis: false };
  const [frame] = helperAt(fn, call, new Set(), { caller: undefined, invocation });
  return writes.flatMap((write) => staticWriteInputs(write, frame, call));
}
