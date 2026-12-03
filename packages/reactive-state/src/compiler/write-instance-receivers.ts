import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isNewExpression,
  isObjectLiteralExpression,
  isSpreadElement,
  type NewExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedCallReturns } from './framed-values.ts';
import type { Callees } from './write-handed-formals.ts';

export type InstanceConstruction = NewExpression | CallExpression;

interface ConstructionReceivers {
  readonly sites: readonly InstanceConstruction[];
  readonly unread: boolean;
}

const MAX_REFLECT_ARGUMENTS = 3;
const FACTORY_RETURNS = new WeakMap<CallExpression, readonly Expression[] | null>();

/** Native Reflect calls have an exact target and optional newTarget slot here. */
function directConstruction(holder: Expression, callees: Callees): holder is InstanceConstruction {
  return (
    isNewExpression(holder) ||
    (isCallExpression(holder) &&
      callees.nativePathOf(holder.expression) === 'Reflect.construct' &&
      holder.arguments.length <= MAX_REFLECT_ARGUMENTS &&
      holder.arguments.every((argument) => !isSpreadElement(argument)))
  );
}

/** Reuse the bounded lexical factory resolver, preserving each returned construction site. */
export function constructionReceivers(holder: Expression, callees: Callees): ConstructionReceivers {
  if (directConstruction(holder, callees)) return { sites: [holder], unread: false };
  if (!isCallExpression(holder)) return { sites: [], unread: false };
  const sites = new Set<InstanceConstruction>();
  const seen = new Set<Node>();
  const pending: Node[] = [holder];
  let unread = false;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (seen.has(node)) continue;
    seen.add(node);
    if (!isExpression(node)) {
      unread ||= !isClassDeclaration(node);
      continue;
    }
    const value = unwrapped(node);
    if (directConstruction(value, callees)) sites.add(value);
    else if (addFactoryCandidates(value, pending)) unread = true;
  }
  return { sites: [...sites], unread };
}

function addFactoryCandidates(value: Expression, pending: Node[]): boolean {
  if (!isCallExpression(value)) return !closedOtherValue(value);
  const answers = factoryReturns(value);
  if (answers === undefined) return true;
  let unread = false;
  for (const answer of answers) {
    const candidates = candidatesOf(answer);
    unread ||= candidates.unresolved;
    pending.push(...candidates.values);
  }
  return unread;
}

function closedOtherValue(value: Expression): boolean {
  return (
    isObjectLiteralExpression(value) ||
    isArrayLiteralExpression(value) ||
    isClassExpression(value) ||
    framedQuietPrimitive(value)
  );
}

function factoryReturns(call: CallExpression): readonly Expression[] | undefined {
  const cached = FACTORY_RETURNS.get(call);
  if (cached !== undefined) return cached ?? undefined;
  const found = framedCallReturns(call, frameDeclarationOf);
  FACTORY_RETURNS.set(call, found ?? null);
  return found;
}
