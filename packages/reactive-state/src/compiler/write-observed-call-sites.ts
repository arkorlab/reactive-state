import {
  type CallExpression,
  type Expression,
  type ForOfStatement,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isConditionalExpression,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isPropertyAccessExpression,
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
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { constantInitializer, constantOrigin, framedSourceValues } from './framed-sources.ts';
import { framedLocalCallable } from './framed-values.ts';
import { hasSeparateRuntimeExport } from './native-prototype-globals.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { useOf } from './uses.ts';
import { possibleCallbacks, runsOnCall } from './write-deletion-calls.ts';
import { referencesOf } from './write-handed-references.ts';

const INVOCATIONS = new WeakMap<SourceFile, ReadonlyMap<Node, readonly Node[]>>();
const FIRST_NEXT = new WeakMap<CallExpression, CallExpression | null>();
const FIRST_RESUMES = new WeakMap<Node, Node>();
const FIRST_YIELD = new WeakMap<Node, number>();
const PROJECTED = new WeakMap<Node, WeakMap<Node, readonly Node[]>>();
const PROJECTED_AFTER_YIELD = new WeakMap<Node, WeakMap<Node, readonly Node[]>>();

/** A nested callback contributes at the sites that may run it, where those sites can be read. */
export function observedCallSites(call: Node, allocation: Node): readonly Node[] {
  const scope = executionOwner(call);
  const owner = executionOwner(allocation);
  if (scope === owner || !localCallableScope(scope)) return [call];
  const afterYield = followsFirstYield(scope, call);
  const projected = afterYield ? PROJECTED_AFTER_YIELD : PROJECTED;
  const scopes = projected.get(owner) ?? new WeakMap<Node, readonly Node[]>();
  const known = scopes.get(scope);
  if (known !== undefined) return known;
  const found = projectedCalls(
    { scope, afterYield },
    owner,
    sourceInvocations(call.getSourceFile()),
  );
  scopes.set(scope, found);
  projected.set(owner, scopes);
  return found;
}

interface Execution {
  readonly scope: Node;
  readonly afterYield: boolean;
}

function projectedCalls(
  initial: Execution,
  owner: Node,
  invocations: ReadonlyMap<Node, readonly Node[]>,
): readonly Node[] {
  const found = new Set<Node>();
  const seen = new Set<Node>();
  const afterYield = new Set<Node>();
  const pending = [initial];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const visited = each.afterYield ? afterYield : seen;
    if (visited.has(each.scope)) continue;
    visited.add(each.scope);
    const calls = invocations.get(each.scope) ?? [];
    for (const site of calls) {
      if (each.afterYield && FIRST_RESUMES.get(site) === each.scope) continue;
      const caller = executionOwner(site);
      if (caller === owner || !localCallableScope(caller)) {
        found.add(site);
        continue;
      }
      pending.push({ scope: caller, afterYield: followsFirstYield(caller, site) });
    }
  }
  return [...found];
}

function followsFirstYield(scope: Node, at: Node): boolean {
  return at.pos >= firstYield(scope);
}

export function firstYield(scope: Node): number {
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
function sourceInvocations(source: SourceFile): ReadonlyMap<Node, readonly Node[]> {
  const known = INVOCATIONS.get(source);
  if (known !== undefined) return known;
  const found = new Map<Node, Node[]>();
  const browserOnly = browserOnlyIn(source);
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (browserOnly(node) || isTypeOnly(node)) continue;
    if (isCallExpression(node)) recordInvoked(node, found);
    if (isForOfStatement(node)) recordIteration(node, found);
    if (isIdentifier(node) && readsBinding(node)) recordEscape(node, found);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  INVOCATIONS.set(source, found);
  return found;
}

function recordInvoked(call: CallExpression, found: Map<Node, Node[]>): void {
  if (!framedPossibleBranch(call)) return;
  const fn = framedLocalCallable(call.expression, frameDeclarationOf);
  if (fn !== undefined && runsOnCall(fn)) record(found, fn, call);
  const resumed = resumedGenerator(call);
  if (resumed !== undefined) record(found, resumed, call);
  for (const callback of possibleCallbacks(call)) record(found, callback, call);
}

/** An explicit `.next()` can prove that only a generator's first segment runs. */
function resumedGenerator(call: CallExpression): Node | undefined {
  const target = unwrapped(call.expression);
  const receiver = nextReceiver(target);
  if (receiver === undefined) return undefined;
  const generator = knownGenerator(receiver);
  if (generator === undefined) return undefined;
  const { acquired, fn } = generator;
  if (firstYield(fn) === Infinity) return fn;
  if (unwrapped(receiver) === acquired || firstResume(acquired) === call)
    FIRST_RESUMES.set(call, fn);
  return fn;
}

/** Iteration resumes a known generator at the loop that advances it. */
function recordIteration(loop: ForOfStatement, found: Map<Node, Node[]>): void {
  if (!framedPossibleBranch(loop)) return;
  const pending = [loop.expression];
  const seen = new Set<Expression>();
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const value = constantOrigin(source);
    if (value === undefined || seen.has(value)) continue;
    seen.add(value);
    if (isConditionalExpression(value) || isBinaryExpression(value)) {
      pending.push(...(framedSourceValues(value) ?? []));
      continue;
    }
    const generator = knownGenerator(value);
    if (generator === undefined) continue;
    const { fn } = generator;
    const asynchronous =
      fn.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) === true;
    if (!asynchronous || loop.awaitModifier !== undefined) record(found, fn, loop);
  }
}

function knownGenerator(
  receiver: Expression,
): { readonly acquired: CallExpression; readonly fn: Answering } | undefined {
  const acquired = constantOrigin(receiver);
  if (acquired === undefined || !isCallExpression(acquired)) return undefined;
  const fn = framedLocalCallable(acquired.expression, frameDeclarationOf);
  if (fn === undefined || runsOnCall(fn)) return undefined;
  return { acquired, fn };
}

export function nextReceiver(target: Node): Expression | undefined {
  return (isPropertyAccessExpression(target) || isElementAccessExpression(target)) &&
    frameMemberName(target) === 'next'
    ? target.expression
    : undefined;
}

interface IteratorBinding {
  readonly declaration: VariableDeclaration;
  readonly name: Identifier;
  readonly statement: VariableStatement;
}

function iteratorBinding(source: Expression): IteratorBinding | undefined {
  const { at, parent } = useOf(source);
  if (!isVariableDeclaration(parent) || !isConstInitializer(at, parent)) return undefined;
  if (hasSeparateRuntimeExport(parent)) return undefined;
  const { name } = parent;
  const statement = parent.parent.parent;
  return isIdentifier(name) && isVariableStatement(statement)
    ? { declaration: parent, name, statement }
    : undefined;
}

export function firstResume(acquired: CallExpression): CallExpression | undefined {
  const known = FIRST_NEXT.get(acquired);
  if (known !== undefined) return known ?? undefined;
  const binding = iteratorBinding(acquired);
  const first = binding === undefined ? undefined : firstLocalResume(binding);
  FIRST_NEXT.set(acquired, first ?? null);
  return first;
}

/** Within one block, immutable aliases and direct next calls prove the first resume at most once. */
function firstLocalResume(binding: IteratorBinding): CallExpression | undefined {
  const scope = binding.statement.parent;
  if (!isBlock(scope) && !isSourceFile(scope)) return undefined;
  const pending = [binding];
  const seen = new Set<VariableDeclaration>();
  let first: CallExpression | undefined;
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each.declaration)) continue;
    seen.add(each.declaration);
    const sites = localResumes(each, scope, pending);
    if (sites === undefined) return undefined;
    for (const next of sites) {
      if (first === undefined || next.pos < first.pos) first = next;
    }
  }
  return first;
}

function localResumes(
  binding: IteratorBinding,
  scope: Node,
  aliases: IteratorBinding[],
): readonly CallExpression[] | undefined {
  const sites: CallExpression[] = [];
  const reads = referencesOf({ ...binding, scope });
  for (const read of reads) {
    const alias = iteratorBinding(read);
    if (alias?.statement.parent === scope) {
      if (alias.statement.pos < binding.statement.end) return undefined;
      aliases.push(alias);
      continue;
    }
    const next = localNext(read, scope);
    if (next === undefined || next.pos < binding.statement.end) return undefined;
    sites.push(next);
  }
  return sites;
}

function localNext(reference: Identifier, scope: Node): CallExpression | undefined {
  const { at, parent: member } = useOf(reference);
  if (!Object.is(nextReceiver(member), at)) return undefined;
  const { at: callee, parent: call } = useOf(member);
  if (!isCallExpression(call) || call.expression !== callee) return undefined;
  return resumeStatement(call)?.parent === scope ? call : undefined;
}

function resumeStatement(call: CallExpression): Node | undefined {
  const { at, parent } = useOf(call);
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
