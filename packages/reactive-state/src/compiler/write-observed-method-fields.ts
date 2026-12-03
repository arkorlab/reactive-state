import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isMethodDeclaration,
  isNewExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { candidatesOf } from './class-candidates.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { constantOrigin } from './framed-sources.ts';
import { instanceMethods } from './held-class-methods.ts';
import {
  basesOf,
  type Constructible,
  type InstanceField,
  instanceFields,
  invokedMethodFields,
} from './instance-fields.ts';
import { isTypeOnly } from './scope.ts';
import { useOf } from './uses.ts';
import { observationPrecedesWrite } from './write-observation-order.ts';
import { observedCallSites } from './write-observed-call-sites.ts';
import { elementSource, isInstanceRead, type Source } from './write-origin-values.ts';
import {
  deletionMayPrecede,
  type DeletionOrder,
  statementSequencePoint,
} from './write-property-deletions.ts';

interface ReceiverCall {
  readonly call: CallExpression;
  readonly key: string;
}

interface ObservedField {
  readonly field: InstanceField;
  readonly sites: readonly ObservedSite[];
}

interface ObservedSite {
  readonly site: Node;
  readonly order: DeletionOrder;
}

const CALLS = new WeakMap<SourceFile, ReadonlyMap<NewExpression, readonly ReceiverCall[]>>();
const EFFECTS = new WeakMap<NewExpression, readonly ObservedField[]>();

/** Source-method writes on this allocation which may precede the selected observation. */
export function observedMethodFields(
  holder: Expression,
  read: Expression,
  deep: boolean,
  key?: string,
): readonly Source[] {
  const allocation = constantOrigin(holder);
  if (allocation === undefined || !isNewExpression(allocation)) return [];
  const at = statementSequencePoint(read);
  const sources: Source[] = [];
  for (const { sites, field } of methodFields(allocation)) {
    const [first] = field.keys;
    if (key !== undefined && first !== undefined && first !== key) continue;
    if (!deep && field.keys.length > 1) continue;
    if (
      sites.every(({ site, order }) => {
        const canPrecede = deletionMayPrecede(order, at, allocation);
        return !canPrecede || observationPrecedesWrite(read, site, allocation);
      })
    )
      continue;
    sources.push({
      ...elementSource(field.value, deep),
      ...(field.setter !== undefined && { setter: field.setter }),
    });
  }
  return sources;
}

/** A fallback that reads a member's holder uses the selected writes from the original access. */
export function observedWholeMethodFields(name: Identifier): readonly Source[] {
  const { at, parent } = useOf(name);
  if (isInstanceRead(parent) && parent.expression === at) return [];
  if (isVariableDeclaration(parent) && Object.is(parent.initializer, at)) return [];
  return observedMethodFields(name, name, true);
}

/** Ordinary constant aliases share one allocation and never collect writes to another instance. */
function callsByReceiver(source: SourceFile): ReadonlyMap<NewExpression, readonly ReceiverCall[]> {
  const known = CALLS.get(source);
  if (known !== undefined) return known;
  const calls = new Map<NewExpression, ReceiverCall[]>();
  const browserOnly = browserOnlyIn(source);
  const pending: Node[] = [source];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (browserOnly(each) || isTypeOnly(each)) continue;
    if (isCallExpression(each)) recordCall(each, calls);
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  CALLS.set(source, calls);
  return calls;
}

function recordCall(call: CallExpression, calls: Map<NewExpression, ReceiverCall[]>): void {
  const target = unwrapped(call.expression);
  if (!isInstanceRead(target)) return;
  const key = frameMemberName(target);
  if (key === undefined || !framedPossibleBranch(call)) return;
  const allocation = constantOrigin(target.expression);
  if (allocation === undefined || !isNewExpression(allocation)) return;
  const selected = calls.get(allocation) ?? [];
  selected.push({ call, key });
  calls.set(allocation, selected);
}

function methodFields(allocation: NewExpression): readonly ObservedField[] {
  const known = EFFECTS.get(allocation);
  if (known !== undefined) return known;
  const calls = callsByReceiver(allocation.getSourceFile()).get(allocation) ?? [];
  const methods = calls.length === 0 ? undefined : instanceMethods(allocation);
  const receiver = methods === undefined ? undefined : methodReceiver(allocation);
  const options =
    receiver === undefined ? undefined : { receiver, dataKeys: observedOwnData(receiver) };
  const found: ObservedField[] = [];
  for (const { call, key } of calls) {
    const selected = methods?.get(key);
    if (selected === undefined) continue;
    const sites = observedCallSites(call, allocation);
    if (sites.length === 0) continue;
    const observations = sites.map((site) => {
      const order = statementSequencePoint(site) ?? null;
      return { site, order };
    });
    for (const field of selectedMethodFields(call, selected, options))
      found.push({ sites: observations, field });
  }
  EFFECTS.set(allocation, found);
  return found;
}

function selectedMethodFields(
  call: CallExpression,
  selected: readonly Node[],
  options: Parameters<typeof invokedMethodFields>[3],
): readonly InstanceField[] {
  const seen = new Set<Node>();
  return selected.flatMap((method) =>
    isMethodDeclaration(method) ? invokedMethodFields(method, call, seen, options) : [],
  );
}

function methodReceiver(allocation: NewExpression): ClassLikeDeclaration | undefined {
  const { values, unresolved } = candidatesOf(allocation.expression);
  const [actual] = values;
  if (actual === undefined || unresolved || values.length !== 1) return undefined;
  return isClassDeclaration(actual) || isClassExpression(actual) ? actual : undefined;
}

const OBSERVED_OWN_DATA = new WeakMap<ClassLikeDeclaration, ReadonlySet<string | undefined>>();

/** Native definitions installed during construction can shadow a setter at a later method call. */
function observedOwnData(receiver: ClassLikeDeclaration): ReadonlySet<string | undefined> {
  const known = OBSERVED_OWN_DATA.get(receiver);
  if (known !== undefined) return known;
  const keys = new Set<string | undefined>();
  const seen = new Set<Constructible>();
  const pending: Constructible[] = [receiver];
  for (let owner = pending.pop(); owner !== undefined; owner = pending.pop()) {
    if (seen.has(owner)) continue;
    seen.add(owner);
    const fields = instanceFields(owner, receiver) ?? [];
    for (const field of fields)
      if (field.keys.length === 1 && field.defined === true) keys.add(field.keys[0]);
    pending.push(...(basesOf(owner)?.constructibles ?? []));
  }
  OBSERVED_OWN_DATA.set(receiver, keys);
  return keys;
}
