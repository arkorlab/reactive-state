import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isForOfStatement,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  isYieldExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { constantOrigin, framedNativeConstructor, framedSourceValues } from './framed-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { memberIterators } from './write-iterator-members.ts';
import type { StaticExecutionSite } from './write-members.ts';
import type { StaticExecution } from './write-statics.ts';

const ITERATING_CONSTRUCTORS = new Set([
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  ...TYPED_ARRAY_CONSTRUCTORS,
]);
const CONSUMERS = new Set([
  'Array.from',
  'Map.groupBy',
  'Object.fromEntries',
  'Object.groupBy',
  'Promise.all',
  'Promise.allSettled',
  'Promise.any',
  'Promise.race',
]);
export type GeneratorPhase = 'creation' | 'first' | 'resumed';
interface Acquisition {
  readonly call: CallExpression;
  readonly next: Expression | undefined;
  readonly async: boolean;
}

/** The syntax that may advance an iterator, including delegation from another generator. */
export function isIterationSite(node: Node): node is StaticExecutionSite {
  return (
    isAwaitExpression(node) ||
    isCallExpression(node) ||
    isNewExpression(node) ||
    isSpreadElement(node) ||
    isForOfStatement(node) ||
    (isYieldExpression(node) && node.asteriskToken !== undefined) ||
    (isVariableDeclaration(node) && isArrayBindingPattern(node.name)) ||
    (isBinaryExpression(node) &&
      node.operatorToken.kind === SyntaxKind.EqualsToken &&
      isArrayLiteralExpression(unwrapped(node.left)))
  );
}

export function nextReceiver(target: Node): Expression | undefined {
  return (isPropertyAccessExpression(target) || isElementAccessExpression(target)) &&
    frameMemberName(target) === 'next'
    ? target.expression
    : undefined;
}

/** TypedArray.from requires the constructor as its receiver. A detached method cannot iterate. */
function consumingCall(call: CallExpression): boolean {
  const target = unwrapped(call.expression);
  if (CONSUMERS.has(globalPathOf(target)?.join('.') ?? '')) return true;
  return (
    (isPropertyAccessExpression(target) || isElementAccessExpression(target)) &&
    frameMemberName(target) === 'from' &&
    framedNativeConstructor(target.expression, TYPED_ARRAY_CONSTRUCTORS)
  );
}

function iteratedInputs(site: StaticExecutionSite): readonly Expression[] {
  if (isAwaitExpression(site)) return [];
  if (isForOfStatement(site) || isSpreadElement(site)) return [site.expression];
  if (isYieldExpression(site))
    return site.asteriskToken === undefined || site.expression === undefined
      ? []
      : [site.expression];
  if (isVariableDeclaration(site))
    return isArrayBindingPattern(site.name) &&
      site.name.elements.length > 0 &&
      site.initializer !== undefined
      ? [site.initializer]
      : [];
  if (isBinaryExpression(site)) {
    const left = unwrapped(site.left);
    return isArrayLiteralExpression(left) && left.elements.length > 0 ? [site.right] : [];
  }
  const consumes = isNewExpression(site)
    ? framedNativeConstructor(site.expression, ITERATING_CONSTRUCTORS)
    : consumingCall(site);
  return consumes ? nativeArgumentAt(site, site.arguments ?? [], 0) : [];
}

/** Bind the receiver and arguments at acquisition, and place its body writes at iteration. */
export function generatorAcquisitions(site: StaticExecutionSite): Acquisition[] {
  const next = isCallExpression(site) ? nextReceiver(unwrapped(site.expression)) : undefined;
  const pending = next === undefined ? [...iteratedInputs(site)] : [next];
  if (pending.length === 0) return [];
  const async = next !== undefined || acceptsAsyncIterator(site);
  const found: Acquisition[] = [];
  const seen = new Set<Expression>();
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const value = constantOrigin(source) ?? unwrapped(source);
    if (seen.has(value)) continue;
    seen.add(value);
    if (isIdentifier(value)) {
      pending.push(...heldIterators(value));
    } else if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      pending.push(...memberIterators(value));
    } else if (isConditionalExpression(value) || isBinaryExpression(value)) {
      pending.push(...(framedSourceValues(value) ?? []));
    } else if (isCallExpression(value)) {
      found.push({ call: value, next, async });
    }
  }
  return found;
}

/** Each binding or destructuring assignment copies the iterator available where its source is read. */
function heldIterators(name: Identifier): Expression[] {
  const selected = framedHeldValues(name, [], name);
  if (selected === undefined) return [];
  const entries =
    selected.initial === undefined ? selected.held : [selected.initial, ...selected.held];
  return entries.flatMap(({ value, keys }) => {
    return framedSelectedValues(value, keys, value)
      .filter((entry) => entry.keys.length === 0)
      .map((entry) => entry.value);
  });
}

/** An async generator delegates using the async iterator protocol, as does for-await-of. */
function acceptsAsyncIterator(site: StaticExecutionSite): boolean {
  if (isForOfStatement(site)) return site.awaitModifier !== undefined;
  if (!isYieldExpression(site)) return false;
  const owner = executionOwner(site);
  return (
    isAnswering(owner) &&
    owner.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) === true
  );
}

export function staticGenerator(method: StaticExecution): boolean {
  return isMethodDeclaration(method) && method.asteriskToken !== undefined;
}

export function iterableMethod(
  method: StaticExecution,
  consumption: { readonly async: boolean },
): boolean {
  return (
    staticGenerator(method) &&
    (consumption.async ||
      method.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) !== true)
  );
}
