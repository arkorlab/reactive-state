import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isMethodDeclaration,
  isNewExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { constantOrigin } from './framed-sources.ts';
import { instanceMethods } from './held-class-methods.ts';
import { directFieldWrites, type InstanceField } from './instance-fields.ts';
import { isTypeOnly } from './scope.ts';
import { useOf } from './uses.ts';
import { helperAt, helperFieldValues } from './write-instance-helper-inputs.ts';
import { ownNodes } from './write-instance-walk.ts';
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
  readonly at: DeletionOrder;
}

const CALLS = new WeakMap<SourceFile, ReadonlyMap<NewExpression, readonly ReceiverCall[]>>();
const ROOT_WRITES = new WeakMap<Node, readonly InstanceField[]>();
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
  for (const { at: written, field } of methodFields(allocation)) {
    const [first] = field.keys;
    if (key !== undefined && first !== undefined && first !== key) continue;
    if ((!deep && field.keys.length > 1) || !deletionMayPrecede(written, at, allocation)) continue;
    sources.push(elementSource(field.value, deep));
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
  const found: ObservedField[] = [];
  for (const { call, key } of calls) {
    const selected = methods?.get(key);
    if (selected === undefined) continue;
    const at = statementSequencePoint(call) ?? null;
    const seen = new Set<Node>();
    for (const method of selected) {
      if (!isMethodDeclaration(method) || seen.has(method)) continue;
      for (const field of invokedMethodFields(method, call, seen)) found.push({ at, field });
    }
  }
  EFFECTS.set(allocation, found);
  return found;
}

function invokedMethodFields(method: Node, call: CallExpression, seen: Set<Node>): InstanceField[] {
  const fields: InstanceField[] = [];
  for (const helper of helperAt(method, call, undefined, seen)) {
    for (const roots of [helper.defaults, helper.roots]) {
      for (const root of roots) {
        for (const field of writesIn(root)) {
          const writes = helperFieldValues(field.value, helper);
          fields.push(...writes.map((source) => ({ ...field, ...source })));
        }
      }
    }
  }
  return fields;
}

/** Each source body is scanned once, independently of the arguments at its visible calls. */
function writesIn(root: Node): readonly InstanceField[] {
  const known = ROOT_WRITES.get(root);
  if (known !== undefined) return known;
  const found: InstanceField[] = [];
  ownNodes(root, (node) => {
    if (framedPossibleBranch(node)) found.push(...directFieldWrites(node));
    return [];
  });
  ROOT_WRITES.set(root, found);
  return found;
}
