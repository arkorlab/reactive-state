import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { framedLocalCallable } from './framed-values.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { useOf } from './uses.ts';
import { possibleCallbacks, runsOnCall } from './write-deletion-calls.ts';

const INVOCATIONS = new WeakMap<SourceFile, ReadonlyMap<Node, readonly Node[]>>();
const PROJECTED = new WeakMap<Node, WeakMap<Node, readonly Node[]>>();

/** A nested callback contributes at the sites that may run it, where those sites can be read. */
export function observedCallSites(call: CallExpression, allocation: Expression): readonly Node[] {
  const scope = executionOwner(call);
  const owner = executionOwner(allocation);
  if (scope === owner || !localCallableScope(scope)) return [call];
  const scopes = PROJECTED.get(owner) ?? new WeakMap<Node, readonly Node[]>();
  const known = scopes.get(scope);
  if (known !== undefined) return known;
  const found = projectedCalls(scope, owner, sourceInvocations(call.getSourceFile()));
  scopes.set(scope, found);
  PROJECTED.set(owner, scopes);
  return found;
}

function projectedCalls(
  scope: Node,
  owner: Node,
  invocations: ReadonlyMap<Node, readonly Node[]>,
): readonly Node[] {
  const found = new Set<Node>();
  const seen = new Set<Node>();
  const pending = [scope];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    const calls = invocations.get(each);
    if (calls === undefined) continue;
    for (const site of calls) {
      const caller = executionOwner(site);
      if (caller === owner || !localCallableScope(caller)) found.add(site);
      else pending.push(caller);
    }
  }
  return [...found];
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

/** Only `.next()` on a known generator iterator records a possible body execution. */
function resumedGenerator(call: CallExpression): Node | undefined {
  const target = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) ||
    frameMemberName(target) !== 'next'
  )
    return undefined;
  const acquired = constantOrigin(target.expression);
  if (acquired === undefined || !isCallExpression(acquired)) return undefined;
  const fn = framedLocalCallable(acquired.expression, frameDeclarationOf);
  if (fn === undefined || runsOnCall(fn)) return undefined;
  return fn;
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
