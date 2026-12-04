import {
  type CallExpression,
  type Expression,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isForOfStatement,
  isMethodDeclaration,
  isNewExpression,
  isSpreadElement,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import type { StaticExecutionSite } from './write-members.ts';
import { firstResume, firstYield, nextReceiver } from './write-observed-call-sites.ts';
import type { StaticExecution } from './write-statics.ts';

const COLLECTIONS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);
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
interface Consumption {
  readonly call: CallExpression;
  readonly phase: 'first' | 'resumed';
  readonly async: boolean;
}

function iteratedInput(site: StaticExecutionSite): Expression | undefined {
  if (isForOfStatement(site) || isSpreadElement(site)) return site.expression;
  if (isVariableDeclaration(site))
    return isArrayBindingPattern(site.name) && site.name.elements.length > 0
      ? site.initializer
      : undefined;
  if (isBinaryExpression(site)) {
    const left = unwrapped(site.left);
    return isArrayLiteralExpression(left) && left.elements.length > 0 ? site.right : undefined;
  }
  const name = globalPathOf(unwrapped(site.expression))?.join('.');
  if (name === undefined || !(isNewExpression(site) ? COLLECTIONS : CONSUMERS).has(name))
    return undefined;
  return site.arguments?.[0];
}

/** Bind the receiver and arguments at acquisition, and place its body writes at iteration. */
export function generatorConsumptions(site: StaticExecutionSite): Consumption[] {
  const next = isCallExpression(site) ? nextReceiver(unwrapped(site.expression)) : undefined;
  const input = next ?? iteratedInput(site);
  if (input === undefined) return [];
  const async = next !== undefined || (isForOfStatement(site) && site.awaitModifier !== undefined);
  const found: Consumption[] = [];
  const pending = [input];
  const seen = new Set<Expression>();
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const value = constantOrigin(source);
    if (value === undefined || seen.has(value)) continue;
    seen.add(value);
    if (isConditionalExpression(value) || isBinaryExpression(value)) {
      pending.push(...(framedSourceValues(value) ?? []));
    } else if (isCallExpression(value)) {
      const first =
        next !== undefined && (unwrapped(next) === value || Object.is(firstResume(value), site));
      found.push({ call: value, phase: first ? 'first' : 'resumed', async });
    }
  }
  return found;
}

export function staticGenerator(method: StaticExecution): boolean {
  return isMethodDeclaration(method) && method.asteriskToken !== undefined;
}

/** Defaults execute at acquisition. A proven first next stops at the first unconditional yield. */
export function generatorReaches(
  phase: GeneratorPhase | undefined,
  method: StaticExecution,
  at: Node,
  inDefault: boolean,
): boolean {
  if (phase === undefined) return true;
  if (phase === 'creation' || inDefault) return phase === 'creation' && inDefault;
  return phase !== 'first' || at.pos < firstYield(method);
}

export function iterableMethod(method: StaticExecution, consumption: Consumption): boolean {
  return (
    staticGenerator(method) &&
    (consumption.async ||
      method.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) !== true)
  );
}
