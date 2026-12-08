import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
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
import { framedFactoryCall } from './framed-factory-calls.ts';
import { framedMemberNames } from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedLocalCallable } from './framed-values.ts';
import { memberMethods } from './held-class-methods.ts';
import { immediateBody } from './immediate-body.ts';
import { parameterDefaultAt } from './input-defaults.ts';
import { borrowedMethodReader } from './write-borrowed-methods.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { possibleCallbacks, staticOrPrototypeMethods } from './write-deletion-calls.ts';
import {
  type GeneratorPhase,
  iterableMethod,
  staticGenerator,
} from './write-generator-iteration.ts';
import { isStatic } from './write-handed-classes.ts';
import { helperAt, type InstanceHelper } from './write-instance-helper-inputs.ts';
import { helperBases } from './write-instance-prototype-entries.ts';
import { type MemberGiven, type StaticExecutionSite, staticMethodWrites } from './write-members.ts';
import {
  delegatedCallSites,
  delegatedPhase,
  freshDelegation,
  generatorConsumptions,
  generatorReaches,
  observedCallSites,
} from './write-observed-call-sites.ts';
import { type DeletionOrder, statementSequencePoint } from './write-property-deletions.ts';
import { staticExpansions } from './write-static-expansions.ts';
import { staticWriteInputs } from './write-static-inputs.ts';
import {
  type StaticReceiver,
  type StaticReceivers,
  staticSetterWork,
} from './write-static-setters.ts';
import { type StaticExecution, staticOwner, staticThisBody } from './write-statics.ts';

type Key = string | undefined;

export interface CalledStaticWrite {
  readonly write: MemberGiven;
  readonly sites: readonly {
    readonly node: Node;
    readonly order: DeletionOrder;
    readonly target?: Expression;
  }[];
}

type ClassWrites = Map<Key, CalledStaticWrite[]>;
interface NestedSite {
  readonly site: StaticExecutionSite;
  /** Empty for a call reachable from the body irrespective of omitted arguments. */
  readonly defaults: readonly Expression[];
}

type FileWrites = ReadonlyMap<ClassLikeDeclaration, ClassWrites>;
interface MethodIndex {
  readonly names: ReadonlySet<string>;
  readonly helpers: boolean;
  readonly generators: boolean;
  readonly setterNames: ReadonlySet<string | undefined>;
  readonly active: ReadonlyMap<StaticExecution, readonly MemberGiven[]>;
  readonly nested: ReadonlyMap<StaticExecution, readonly NestedSite[]>;
  readonly relative: WeakMap<ClassLikeDeclaration, WeakMap<StaticExecution, StaticCallResolver>>;
  readonly unresolved: WeakMap<ClassLikeDeclaration, readonly MethodDeclaration[]>;
}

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
  const active = new Map<StaticExecution, readonly MemberGiven[]>();
  const prefixes = new Map<StaticExecution, ReadonlySet<Node>>();
  for (const [method, writes] of methods) {
    const prefix = methodPrefix(method, prefixes);
    if (prefix === undefined) continue;
    const reached = writes.filter(({ value, writtenAt, definedAt }) => {
      const site = writtenAt ?? definedAt ?? value;
      return inPrefix(site, prefix) || parameterDefaultAt(site, method) !== undefined;
    });
    if (reached.length === 0) continue;
    active.set(method, reached);
  }
  if (active.size === 0) return found;
  const { top, nested } = callLocations(calls, prefixes);
  for (const method of nested.keys()) if (!active.has(method)) active.set(method, []);
  const indexed: MethodIndex = {
    ...activeNames(active),
    active,
    nested,
    relative: new WeakMap(),
    unresolved: new WeakMap(),
  };
  const resolver = staticCallResolver(indexed, staticReceivers);
  for (const call of top) indexCall(call, indexed, resolver, found);
  return found;
}

function activeNames(
  active: ReadonlyMap<StaticExecution, readonly MemberGiven[]>,
): Pick<MethodIndex, 'names' | 'setterNames' | 'helpers' | 'generators'> {
  let helpers = false;
  let generators = false;
  const names = new Set<string>();
  const setterNames = new Set<string | undefined>();
  for (const method of active.keys()) {
    generators ||= staticGenerator(method);
    if (isArrowFunction(method)) {
      helpers = true;
      continue;
    }
    const name = keyOf(method.name);
    if (isSetAccessorDeclaration(method)) setterNames.add(name);
    else if (name !== undefined) names.add(name);
  }
  return { names, setterNames, helpers, generators };
}

/** A method's synchronous call sites must be reached from an invocation of that method. */
function callLocations(
  calls: readonly StaticExecutionSite[],
  prefixes: Map<StaticExecution, ReadonlySet<Node>>,
): {
  top: readonly StaticExecutionSite[];
  nested: ReadonlyMap<StaticExecution, readonly NestedSite[]>;
} {
  const top: StaticExecutionSite[] = [];
  const nested = new Map<StaticExecution, NestedSite[]>();
  for (const call of calls) {
    const method = enclosingStaticMethod(call);
    if (method === undefined) {
      top.push(call);
      continue;
    }
    const prefix = methodPrefix(method, prefixes);
    if (prefix === undefined || method.body === undefined || !framedPossibleBranch(call)) continue;
    const projections = observedCallSites(call, method.body).filter(
      (site) => executionOwner(site) === method,
    );
    const fromBody = projections.some((site) => inPrefix(site, prefix));
    const defaults = fromBody
      ? []
      : projections.flatMap((site) => parameterDefaultAt(site, method) ?? []);
    if (!fromBody && defaults.length === 0) continue;
    const found = nested.get(method) ?? [];
    found.push({ site: call, defaults });
    nested.set(method, found);
  }
  return { top, nested };
}

function enclosingStaticMethod(call: StaticExecutionSite): StaticExecution | undefined {
  let scope = executionOwner(call);
  while (isArrowFunction(scope) || isFunctionDeclaration(scope) || isFunctionExpression(scope)) {
    if (isArrowFunction(scope) && staticThisBody(scope) !== undefined) return scope;
    scope = executionOwner(scope);
  }
  return (isMethodDeclaration(scope) || isSetAccessorDeclaration(scope)) && isStatic(scope)
    ? scope
    : undefined;
}

function methodPrefix(
  method: StaticExecution,
  known: Map<StaticExecution, ReadonlySet<Node>>,
): ReadonlySet<Node> | undefined {
  if (method.body === undefined) return undefined;
  const prefix = known.get(method) ?? new Set(immediateBody(method.body, 'possible'));
  known.set(method, prefix);
  return prefix;
}

function inPrefix(node: Node, prefix: ReadonlySet<Node>): boolean {
  for (let at = node; !isSourceFile(at); at = at.parent) if (prefix.has(at)) return true;
  return false;
}

function indexCall(
  call: StaticExecutionSite,
  indexed: MethodIndex,
  resolver: StaticCallResolver,
  found: Map<ClassLikeDeclaration, ClassWrites>,
): void {
  const starts = workAt(call, indexed, resolver);
  for (const start of starts) {
    if (start.phase === 'resumed' && freshDelegation(call, start.frame.site)) {
      indexInvocation(
        { call, start: { ...start, phase: 'first' }, segment: 'first' },
        indexed,
        resolver,
        found,
      );
      indexInvocation({ call, start, segment: 'resumed' }, indexed, resolver, found);
    } else indexInvocation({ call, start }, indexed, resolver, found);
  }
}

interface InvocationSite {
  readonly call: StaticExecutionSite;
  readonly start: StaticWork;
  readonly segment?: 'first' | 'resumed';
}

function indexInvocation(
  root: InvocationSite,
  indexed: MethodIndex,
  resolver: StaticCallResolver,
  found: Map<ClassLikeDeclaration, ClassWrites>,
): void {
  const pending = [root.start];
  const expands = staticExpansions();
  for (let work = pending.pop(); work !== undefined; work = pending.pop()) {
    const { owner, method, frame } = work;
    appendInvocationWrites(root, work, indexed, found);
    const nested = indexed.nested.get(method);
    if (nested === undefined) continue;
    const relative = owner === undefined ? resolver : relativeResolver(indexed, owner, method);
    for (const child of nested) {
      if (reachesNested(work, child) && expands(owner, child.site, frame))
        pending.push(...workAt(child.site, indexed, relative, work));
    }
  }
}

interface StaticWork {
  readonly owner: ClassLikeDeclaration | undefined;
  readonly method: StaticExecution;
  readonly frame: InstanceHelper;
  readonly patternTarget?: Expression;
  readonly phase?: GeneratorPhase;
}

function reachesNested(work: StaticWork, { site, defaults }: NestedSite): boolean {
  if (!generatorReaches(work.phase, work.method, site, defaults.length > 0)) return false;
  return defaults.length === 0 || defaults.some((value) => work.frame.defaults.includes(value));
}

function workAt(
  site: StaticExecutionSite,
  indexed: MethodIndex,
  resolver: StaticCallResolver,
  parent?: StaticWork,
): StaticWork[] {
  if (!framedPossibleBranch(site)) return [];
  const ordinary = isCallExpression(site) || isBinaryExpression(site);
  const work: StaticWork[] = ordinary
    ? [...staticSetterWork(site, resolver.receivers, indexed.setterNames, parent?.frame)]
    : [];
  if (isCallExpression(site)) {
    const invocations = [...staticInvocations(site, indexed, resolver)];
    if (parent !== undefined && indexed.helpers)
      invocations.push(...lexicalInvocations(site, indexed, parent.owner));
    for (const invocation of invocations)
      work.push(...invocationFrames(invocation, site, parent?.frame));
  }
  if (indexed.generators) {
    for (const use of generatorConsumptions(site)) {
      for (const invocation of staticInvocations(use.call, indexed, resolver)) {
        const methods = invocation.methods.filter(
          (method) => isMethodDeclaration(method) && iterableMethod(method, use),
        );
        const phase = delegatedPhase(site, use, parent?.phase);
        work.push(...invocationFrames({ ...invocation, methods }, use.call, parent?.frame, phase));
      }
    }
  }
  return work;
}

function invocationFrames(
  { owner, methods, inputs }: StaticInvocation,
  call: CallExpression,
  caller: InstanceHelper | undefined,
  phase: GeneratorPhase = 'creation',
): StaticWork[] {
  return methods.flatMap((method) => {
    if (!isMethodDeclaration(method) && !isArrowFunction(method)) return [];
    const invocation = { inputs, foreignThis: false };
    const frames = helperAt(method, call, new Set(), { caller, invocation });
    const timing = staticGenerator(method) ? { phase } : {};
    return frames.map((frame) => ({ owner, method, frame, ...timing }));
  });
}

/** Lexical helpers keep the outer receiver even when called with an explicit this argument. */
function lexicalInvocations(
  call: CallExpression,
  indexed: MethodIndex,
  owner: ClassLikeDeclaration | undefined,
): readonly StaticInvocation[] {
  const direct = framedFactoryCall(
    call,
    (value) => {
      const fn = framedLocalCallable(value, frameDeclarationOf);
      return fn !== undefined && isArrowFunction(fn) && indexed.active.has(fn) ? fn : undefined;
    },
    frameDeclarationOf,
    true,
  );
  const unknown = { site: call, given: [], unknownFrom: 0 };
  if (direct !== undefined) {
    const inputs = direct.given === null ? unknown : writtenInputs(call, direct.given);
    return [{ methods: [direct.fn], owner, inputs }];
  }
  const methods = possibleCallbacks(call).filter(
    (fn) => isArrowFunction(fn) && indexed.active.has(fn),
  );
  return methods.length === 0 ? [] : [{ methods, owner, inputs: unknown }];
}

function relativeResolver(
  indexed: MethodIndex,
  owner: ClassLikeDeclaration,
  method: StaticExecution,
): StaticCallResolver {
  const cached = indexed.relative.get(owner) ?? new WeakMap<StaticExecution, StaticCallResolver>();
  const lexical = isArrowFunction(method) ? staticThisBody(method) : method;
  const resolver =
    cached.get(method) ??
    staticCallResolver(indexed, (value) => {
      const receiver = value === undefined ? undefined : unwrapped(value);
      if (receiver === undefined || staticThisBody(receiver) !== lexical)
        return staticReceivers(value);
      if (receiver.kind === SyntaxKind.ThisKeyword) return [{ owner, lookup: owner }];
      if (lexical !== undefined && receiver.kind === SyntaxKind.SuperKeyword) {
        const home = lexical.parent;
        if (isClassDeclaration(home) || isClassExpression(home))
          return helperBases(home).classes.map((lookup) => ({ owner, lookup }));
      }
      return staticReceivers(value);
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
  const target = unwrapped(call.expression);
  const detached = isIdentifier(target);
  const source = detached ? constantOrigin(target) : target;
  const direct = selectedStaticMethods(source, indexed, receivers);
  if (direct.length > 0) {
    const inputs = writtenInputs(call);
    return direct.map((selected) => {
      const owner = detached ? undefined : selected.owner;
      return { ...selected, owner, inputs };
    });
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
  root: InvocationSite,
  { owner, method, frame, phase }: StaticWork,
  { active }: MethodIndex,
  found: Map<ClassLikeDeclaration, ClassWrites>,
): void {
  if (owner === undefined) return;
  const writes = (active.get(method) ?? []).flatMap((write) => {
    const at = write.writtenAt ?? write.definedAt ?? write.value;
    const condition = parameterDefaultAt(at, method);
    if (!generatorReaches(phase, method, at, condition !== undefined)) return [];
    if (condition !== undefined && !frame.defaults.includes(condition)) return [];
    return staticWriteInputs(write, frame, frame.site);
  });
  if (writes.length === 0) return;
  const target = root.start.patternTarget;
  const sites = delegatedCallSites(root.call, owner, root.segment).map((node) => {
    const order = statementSequencePoint(node) ?? null;
    return {
      node,
      order,
      ...(target !== undefined && node === root.call && { target }),
    };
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
