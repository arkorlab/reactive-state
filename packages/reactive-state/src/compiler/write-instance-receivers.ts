import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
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
import { constantOrigin, framedCondition } from './framed-sources.ts';
import { framedCallReturns } from './framed-values.ts';
import type { Callees } from './write-handed-formals.ts';
import type { InstanceRead, InstanceReceiver } from './write-origin-values.ts';

export type InstanceConstruction = NewExpression | CallExpression;

interface ConstructionReceivers {
  readonly sites: readonly InstanceConstruction[];
  readonly unread: boolean;
  readonly other: boolean;
}

const MAX_REFLECT_ARGUMENTS = 3;
const FACTORY_RETURNS = new WeakMap<CallExpression, readonly Expression[] | null>();
const OBSERVED = new WeakMap<InstanceRead, WeakMap<InstanceConstruction, InstanceReceiver>>();

/** Repeated getter answers at the same observation and construction share their recursion and result caches. */
export function observedInstance(
  observation: InstanceRead,
  site: InstanceConstruction,
  result: Expression,
): InstanceReceiver {
  const sites = OBSERVED.get(observation) ?? new WeakMap<InstanceConstruction, InstanceReceiver>();
  const known = sites.get(site);
  if (known !== undefined) return known;
  const receiver = { site, result, observation };
  sites.set(site, receiver);
  OBSERVED.set(observation, sites);
  return receiver;
}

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

/** Preserve each construction site reached through an explicit receiver choice or a local factory. */
export function constructionReceivers(holder: Expression, callees: Callees): ConstructionReceivers {
  if (directConstruction(holder, callees)) return { sites: [holder], unread: false, other: false };
  if (!isCallExpression(holder) && !isConditionalExpression(holder))
    return { sites: [], unread: false, other: true };
  const sites = new Set<InstanceConstruction>();
  const seen = new Set<Node>();
  const pending: Node[] = [holder];
  let unread = false;
  let other = false;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (seen.has(node)) continue;
    seen.add(node);
    const remaining = visitReceiver(node, callees, sites, pending);
    unread ||= remaining === 'unread';
    other ||= remaining === 'other';
  }
  return { sites: [...sites], unread, other: other || unread || sites.size === 0 };
}

/** Collect a concrete construction or report a viable receiver from any other source. */
function visitReceiver(
  node: Node,
  callees: Callees,
  sites: Set<InstanceConstruction>,
  pending: Node[],
): 'unread' | 'other' | undefined {
  if (!isExpression(node)) return isClassDeclaration(node) ? 'other' : 'unread';
  const value = constantOrigin(node) ?? unwrapped(node);
  if (directConstruction(value, callees)) {
    sites.add(value);
    return undefined;
  }
  if (isConditionalExpression(value)) {
    const taken = framedCondition(value.condition);
    if (taken !== false) pending.push(value.whenTrue);
    if (taken !== true) pending.push(value.whenFalse);
    return undefined;
  }
  if (isCallExpression(value)) return addFactoryCandidates(value, pending) ? 'unread' : undefined;
  return closedOtherValue(value) ? 'other' : 'unread';
}

function addFactoryCandidates(value: CallExpression, pending: Node[]): boolean {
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
