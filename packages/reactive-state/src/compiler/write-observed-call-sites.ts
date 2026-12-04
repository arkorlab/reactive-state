import {
  type AwaitExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  type ExpressionStatement,
  isArrowFunction,
  isAwaitExpression,
  isBlock,
  isBinaryExpression,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isForOfStatement,
  isIdentifier,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isYieldExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
  type VariableDeclaration,
  type VariableStatement,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { framedLocalCallable } from './framed-values.ts';
import { hasSeparateRuntimeExport } from './native-prototype-globals.ts';
import { isBlockScoped, isTypeOnly, readsBinding } from './scope.ts';
import { useOf } from './uses.ts';
import { possibleCallbacks, runsOnCall } from './write-deletion-calls.ts';
import {
  type GeneratorPhase,
  generatorAcquisitions,
  isIterationSite,
  nextReceiver,
} from './write-generator-iteration.ts';
import { referencesOf } from './write-handed-references.ts';
import { iteratorMemberRead, iteratorStorage } from './write-iterator-members.ts';
import type { StaticExecutionSite } from './write-members.ts';

interface SourceInvocations {
  readonly calls: ReadonlyMap<Node, readonly Node[]>;
  readonly awaited: ReadonlyMap<Node, readonly Node[]>;
  readonly consumers: ReadonlyMap<CallExpression, readonly ObservedConsumption[]>;
}

interface ObservedConsumption extends GeneratorConsumption {
  readonly site: StaticExecutionSite;
}

const INVOCATIONS = new WeakMap<SourceFile | Answering, SourceInvocations>();
const FIRST_ITERATOR_USE = new WeakMap<CallExpression, Node | null>();
const FRESH_DELEGATIONS = new WeakMap<Node, Node>();
const FIRST_RESUMES = new WeakMap<Node, Node>();
const FIRST_YIELD = new WeakMap<Node, number>();
function projectionCache() {
  return {
    first: new WeakMap<Node, WeakMap<Node, readonly Node[]>>(),
    resumed: new WeakMap<Node, WeakMap<Node, readonly Node[]>>(),
  };
}
const PROJECTED = projectionCache();
const SETTLED = projectionCache();

/** A nested callback contributes at the sites that may run it, where those sites can be read. */
export function observedCallSites(
  call: Node,
  allocation: Node,
  afterFirst = false,
  settled = false,
): readonly Node[] {
  const scope = executionOwner(call);
  const owner = executionOwner(allocation);
  if (scope === owner || !localCallableScope(scope)) return [call];
  const afterYield = afterFirst || followsFirstYield(scope, call);
  const cache = settled ? SETTLED : PROJECTED;
  const projected = afterYield ? cache.resumed : cache.first;
  const scopes = projected.get(owner) ?? new WeakMap<Node, readonly Node[]>();
  const known = scopes.get(scope);
  if (known !== undefined) return known;
  const found = projectedCalls(
    { scope, afterYield },
    owner,
    sourceInvocations(call.getSourceFile()),
    settled,
  );
  scopes.set(scope, found);
  projected.set(owner, scopes);
  return found;
}

/** A fresh delegate stops at its own first yield on the outer generator's first next. */
export function delegatedCallSites(
  call: Node,
  owner: Node,
  segment: 'first' | 'resumed' | undefined,
  settled = false,
): readonly Node[] {
  if (segment === undefined) return observedCallSites(call, owner, false, settled);
  const continued = observedCallSites(call, owner, true, settled);
  if (segment === 'resumed') return continued;
  const later = new Set(continued);
  return observedCallSites(call, owner, false, settled).filter((site) => !later.has(site));
}

interface Execution {
  readonly scope: Node;
  readonly afterYield: boolean;
}

function projectedCalls(
  initial: Execution,
  owner: Node,
  invocations: SourceInvocations,
  settled: boolean,
): readonly Node[] {
  const found = new Set<Node>();
  const seen = new Set<Node>();
  const afterYield = new Set<Node>();
  const pending = [initial];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const visited = each.afterYield ? afterYield : seen;
    if (visited.has(each.scope)) continue;
    visited.add(each.scope);
    const calls = projectedInvocations(each.scope, invocations, settled);
    for (const site of calls) {
      if (each.afterYield && FIRST_RESUMES.get(site) === each.scope) continue;
      const caller = executionOwner(site);
      if (caller === owner || !localCallableScope(caller)) {
        found.add(site);
        continue;
      }
      const delegated = each.afterYield && FRESH_DELEGATIONS.get(site) === each.scope;
      pending.push({ scope: caller, afterYield: delegated || followsFirstYield(caller, site) });
    }
  }
  return [...found];
}

/** A local async function's continuation is visible to a caller waiting for its result. */
function projectedInvocations(
  scope: Node,
  index: SourceInvocations,
  settled: boolean,
): readonly Node[] {
  const sites = index.calls.get(scope) ?? [];
  if (
    !settled ||
    !isAnswering(scope) ||
    scope.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) !== true
  )
    return sites;
  if (runsOnCall(scope)) return sites.flatMap((site) => index.awaited.get(site) ?? []);
  return sites.filter(
    (site) => isAwaitExpression(site) || isForOfStatement(site) || isYieldExpression(site),
  );
}

/** Nested helpers run at their observed uses inside an already invoked source method. */
export function methodInvocationSites(change: Node, fn: Answering): readonly Node[] {
  const scope = executionOwner(change);
  if (scope === fn || !localCallableScope(scope)) return [change];
  return projectedCalls(
    { scope, afterYield: followsFirstYield(scope, change) },
    fn,
    sourceInvocations(fn),
    false,
  );
}

function followsFirstYield(scope: Node, at: Node): boolean {
  return at.pos >= firstYield(scope);
}

function firstYield(scope: Node): number {
  const known = FIRST_YIELD.get(scope);
  if (known !== undefined) return known;
  const end = firstYieldEnd(scope);
  FIRST_YIELD.set(scope, end);
  return end;
}

/** A written unconditional yield suspends before any subsequent statement in its frame. */
function firstYieldEnd(scope: Node): number {
  if (!isAnswering(scope) || runsOnCall(scope)) return Infinity;
  const body = scope.body;
  if (body === undefined || !isBlock(body)) return Infinity;
  for (const statement of body.statements) {
    if (!isExpressionStatement(statement)) continue;
    const value = unwrapped(statement.expression);
    if (isYieldExpression(value) && value.asteriskToken === undefined) return statement.end;
  }
  return Infinity;
}

/** Callable declarations without an opaque outer holder can be proved never to run. */
function localCallableScope(scope: Node): boolean {
  if (isFunctionDeclaration(scope)) {
    return (
      scope.name !== undefined &&
      framedLocalCallable(scope.name, frameDeclarationOf) === scope &&
      scope.modifiers?.some(({ kind }) => kind === SyntaxKind.ExportKeyword) !== true
    );
  }
  if (!isArrowFunction(scope) && !isFunctionExpression(scope)) return false;
  const { at, parent } = useOf(scope);
  if (isCallExpression(parent)) return true;
  return isConstInitializer(at, parent);
}

function isConstInitializer(at: Node, parent: Node): boolean {
  if (!isVariableDeclaration(parent) || !Object.is(parent.initializer, at)) return false;
  if (!isIdentifier(parent.name) || !Object.is(constantInitializer(parent.name), at)) return false;
  const statement = parent.parent.parent;
  return (
    isVariableStatement(statement) &&
    statement.modifiers?.some(({ kind }) => kind === SyntaxKind.ExportKeyword) !== true
  );
}

/** Index local invocations and other uses that can expose a callable, once per source. */
function sourceInvocations(source: SourceFile | Answering): SourceInvocations {
  const known = INVOCATIONS.get(source);
  if (known !== undefined) return known;
  const found = new Map<Node, Node[]>();
  const awaited = new Map<Node, Node[]>();
  const consumers = new Map<CallExpression, ObservedConsumption[]>();
  const browserOnly = isSourceFile(source) ? browserOnlyIn(source) : undefined;
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (browserOnly?.(node) === true || isTypeOnly(node)) continue;
    if (isCallExpression(node)) recordInvoked(node, found);
    if (isAwaitExpression(node)) recordAwaited(node, awaited);
    if (isIterationSite(node)) recordIteration(node, found, consumers);
    if (isIdentifier(node) && readsBinding(node)) recordEscape(node, found);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  const invocations = { calls: found, awaited, consumers };
  INVOCATIONS.set(source, invocations);
  return invocations;
}

export function consumersOf(call: CallExpression): readonly ObservedConsumption[] {
  return sourceInvocations(call.getSourceFile()).consumers.get(call) ?? [];
}

function recordAwaited(site: AwaitExpression, awaited: Map<Node, Node[]>): void {
  if (!framedPossibleBranch(site)) return;
  const call = constantOrigin(site.expression);
  if (call !== undefined && isCallExpression(call)) record(awaited, call, site);
}

function recordInvoked(call: CallExpression, found: Map<Node, Node[]>): void {
  if (!framedPossibleBranch(call)) return;
  const fn = framedLocalCallable(call.expression, frameDeclarationOf);
  if (fn !== undefined && runsOnCall(fn)) record(found, fn, call);
  for (const callback of possibleCallbacks(call)) record(found, callback, call);
}

/** Resume the local generator at its actual consumer so unconsumed enclosing generators stay idle. */
function recordIteration(
  site: StaticExecutionSite,
  found: Map<Node, Node[]>,
  consumers: Map<CallExpression, ObservedConsumption[]>,
): void {
  if (!framedPossibleBranch(site)) return;
  for (const use of generatorConsumptions(site)) {
    const sites = consumers.get(use.call) ?? [];
    sites.push({ ...use, site });
    consumers.set(use.call, sites);
    const fn = framedLocalCallable(use.call.expression, frameDeclarationOf);
    if (fn === undefined || runsOnCall(fn)) continue;
    if (!use.async && fn.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) === true)
      continue;
    if (use.phase === 'first') FIRST_RESUMES.set(site, fn);
    if (freshDelegation(site, use.call)) FRESH_DELEGATIONS.set(site, fn);
    record(found, fn, site);
  }
}

export interface GeneratorConsumption {
  readonly call: CallExpression;
  readonly async: boolean;
  readonly phase: 'first' | 'resumed';
  readonly settled?: true;
}

export function generatorConsumptions(site: StaticExecutionSite): GeneratorConsumption[] {
  if (isAwaitExpression(site)) {
    const step = constantOrigin(site.expression);
    if (
      step === undefined ||
      !isCallExpression(step) ||
      nextReceiver(unwrapped(step.expression)) === undefined
    )
      return [];
    return generatorConsumptions(step).map((use) => ({ ...use, settled: true }));
  }
  const settled = isForOfStatement(site) && site.awaitModifier !== undefined;
  return generatorAcquisitions(site).map(({ call, next, async }) => {
    const first =
      next !== undefined && (unwrapped(next) === call || Object.is(firstIteratorUse(call), site));
    return {
      call,
      async,
      phase: first ? 'first' : 'resumed',
      ...(settled && { settled: true as const }),
    };
  });
}

/** Delegating an iterator forwards the outer first next only before the iterator has been used. */
export function freshDelegation(site: Node, acquisition: Expression): boolean {
  if (!isYieldExpression(site) || site.asteriskToken === undefined || site.expression === undefined)
    return false;
  return (
    unwrapped(site.expression) === acquisition ||
    (isCallExpression(acquisition) && Object.is(firstIteratorUse(acquisition), site))
  );
}

export function delegatedPhase(
  site: Node,
  use: { readonly call: CallExpression; readonly phase: 'first' | 'resumed' },
  outer: GeneratorPhase | undefined,
): 'first' | 'resumed' {
  return outer === 'first' && freshDelegation(site, use.call) ? 'first' : use.phase;
}

/** Defaults execute at acquisition. A proven first next stops at the first unconditional yield. */
export function generatorReaches(
  phase: GeneratorPhase | undefined,
  method: Node,
  at: Node,
  inDefault: boolean,
): boolean {
  if (phase === undefined) return true;
  if (phase === 'creation' || inDefault) return phase === 'creation' && inDefault;
  return phase !== 'first' || at.pos < firstYield(method);
}

interface IteratorBinding {
  readonly path?: readonly string[];
  readonly declaration: VariableDeclaration;
  readonly name: Identifier;
  readonly statement: VariableStatement | ExpressionStatement;
}

function iteratorBinding(source: Expression): IteratorBinding | undefined {
  const { value, path } = iteratorStorage(source);
  const { at, parent } = useOf(value);
  if (!isVariableDeclaration(parent) || !Object.is(parent.initializer, at)) return undefined;
  const binding = blockIterator(parent);
  return binding === undefined ? undefined : { ...binding, path };
}

function blockIterator(declaration: VariableDeclaration): IteratorBinding | undefined {
  const { name, parent } = declaration;
  if (!isIdentifier(name) || !isVariableDeclarationList(parent) || !isBlockScoped(parent))
    return undefined;
  const statement = parent.parent;
  if (
    !isVariableStatement(statement) ||
    statement.modifiers?.some(({ kind }) => kind === SyntaxKind.ExportKeyword) === true ||
    hasSeparateRuntimeExport(declaration)
  )
    return undefined;
  return { declaration, name, statement };
}

/** A direct reassignment creates a new iterator at that statement, after any earlier resumes. */
function assignedIterator(call: CallExpression): IteratorBinding | undefined {
  const { at, parent } = useOf(call);
  if (
    !isBinaryExpression(parent) ||
    parent.operatorToken.kind !== SyntaxKind.EqualsToken ||
    !Object.is(parent.right, at)
  )
    return undefined;
  const target = unwrapped(parent.left);
  const declaration = isIdentifier(target) ? frameDeclarationOf(target) : undefined;
  if (declaration === undefined || !isVariableDeclaration(declaration)) return undefined;
  const binding = blockIterator(declaration);
  const statement = useOf(parent).parent;
  return binding !== undefined &&
    isExpressionStatement(statement) &&
    statement.parent === binding.statement.parent
    ? { ...binding, statement }
    : undefined;
}

function firstIteratorUse(acquired: CallExpression): Node | undefined {
  const known = FIRST_ITERATOR_USE.get(acquired);
  if (known !== undefined) return known ?? undefined;
  const binding = iteratorBinding(acquired) ?? assignedIterator(acquired);
  const first = binding === undefined ? undefined : firstLocalUse(binding);
  FIRST_ITERATOR_USE.set(acquired, first ?? null);
  return first;
}

/** Within one block, immutable aliases preserve an iterator up to its first resume or escape. */
function firstLocalUse(binding: IteratorBinding): Node | undefined {
  const scope = binding.statement.parent;
  if (!isBlock(scope) && !isSourceFile(scope)) return undefined;
  const pending = [binding];
  const seen = new Set<VariableDeclaration>();
  let first: Node | undefined;
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each.declaration)) continue;
    seen.add(each.declaration);
    const sites = localUses(each, scope, pending);
    if (sites === undefined) return undefined;
    for (const next of sites) {
      if (first === undefined || next.pos < first.pos) first = next;
    }
  }
  return first;
}

function localUses(
  binding: IteratorBinding,
  scope: Node,
  aliases: IteratorBinding[],
): readonly Node[] | undefined {
  const sites: Node[] = [];
  const reads = referencesOf({ ...binding, scope });
  const owner = executionOwner(binding.name);
  const { statement } = binding;
  if (reads.some((read) => executionOwner(read) !== owner)) return undefined;
  if (
    isVariableStatement(statement) &&
    reads.some((read) => read.pos >= statement.pos && read.pos < statement.end)
  )
    return undefined;
  for (const read of reads) {
    if (read.pos < statement.end) continue;
    const member = iteratorMemberRead(read, binding.path ?? []);
    if (member === null) continue;
    if (member === undefined) {
      sites.push(read);
      continue;
    }
    const alias = iteratorBinding(member);
    if (alias?.statement.parent !== scope) {
      sites.push(localResume(member, scope) ?? member);
      continue;
    }
    if (alias.statement.pos < binding.statement.end) return undefined;
    aliases.push(alias);
  }
  return sites;
}

function localResume(reference: Expression, scope: Node): Node | undefined {
  const { at, parent: member } = useOf(reference);
  if (
    isYieldExpression(member) &&
    member.asteriskToken !== undefined &&
    Object.is(member.expression, at)
  )
    return resumeStatement(member)?.parent === scope ? member : undefined;
  if (!Object.is(nextReceiver(member), at)) return undefined;
  const { at: callee, parent: call } = useOf(member);
  if (!isCallExpression(call) || call.expression !== callee) return undefined;
  return resumeStatement(call)?.parent === scope ? call : undefined;
}

function resumeStatement(call: Node): Node | undefined {
  let use = useOf(call);
  while (isAwaitExpression(use.parent)) use = useOf(use.parent);
  const { at, parent } = use;
  if (isExpressionStatement(parent)) return parent;
  if (!isVariableDeclaration(parent) || !Object.is(parent.initializer, at)) return undefined;
  const declarations = parent.parent;
  if (!isVariableDeclarationList(declarations)) return undefined;
  const statement = declarations.parent;
  return declarations.declarations.length === 1 && isVariableStatement(statement)
    ? statement
    : undefined;
}

function recordEscape(value: Expression, found: Map<Node, Node[]>): void {
  const { at, parent } = useOf(value);
  if (isCallExpression(parent) || isExpressionStatement(parent) || isConstInitializer(at, parent))
    return;
  if (
    (isVariableDeclaration(parent) ||
      isFunctionDeclaration(parent) ||
      isFunctionExpression(parent)) &&
    Object.is(parent.name, at)
  )
    return;
  const fn = framedLocalCallable(value, frameDeclarationOf);
  if (fn === undefined || !framedPossibleBranch(parent)) return;
  record(found, fn, parent);
}

function record(found: Map<Node, Node[]>, fn: Node, site: Node): void {
  const calls = found.get(fn) ?? [];
  calls.push(site);
  found.set(fn, calls);
}
