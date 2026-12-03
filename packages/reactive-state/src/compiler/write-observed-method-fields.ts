import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isNewExpression,
  isObjectLiteralExpression,
  isVariableDeclaration,
  isVoidExpression,
  type NewExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { candidatesOf } from './class-candidates.ts';
import { globalPathOf } from './code-globals.ts';
import { presentArrayLikeEntries, writtenArrayLike } from './environment-arraylike-inputs.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { instanceMethods } from './held-class-methods.ts';
import {
  basesOf,
  type Constructible,
  type InstanceField,
  instanceFields,
  invokedMethodFields,
} from './instance-fields.ts';
import { sourceKeepsNativeBind } from './native-bind-sight.ts';
import { isTypeOnly } from './scope.ts';
import { useOf } from './uses.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { type CapturedInputs, capturedInputs, forwardedCall } from './write-forwarded-inputs.ts';
import { observationPrecedesWrite } from './write-observation-order.ts';
import { observedCallSites } from './write-observed-call-sites.ts';
import { elementSource, isInstanceRead, type Source } from './write-origin-values.ts';
import {
  deletionMayPrecede,
  type DeletionOrder,
  statementSequencePoint,
} from './write-property-deletions.ts';
import { spreadElements } from './write-spread-elements.ts';

interface ReceiverCall {
  readonly call: CallExpression;
  readonly methods: readonly Node[];
  readonly inputs?: ConstructorInputs;
}

interface SelectedMethod {
  readonly allocation: NewExpression;
  readonly methods: readonly Node[];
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
const METHODS = new WeakMap<NewExpression, ReadonlyMap<string, readonly Node[]>>();
const BOUND_METHODS = new WeakMap<CallExpression, BoundMethod | null>();
const NO_METHODS: ReadonlyMap<string, readonly Node[]> = new Map();

const WRAPPER = { call: 1, apply: 2, reflect: 3 } as const;
const ARRAY_LIKE_LIMIT = 64;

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
  if (!framedPossibleBranch(call)) return;
  const target = unwrapped(call.expression);
  const direct = sourceMethod(target);
  if (direct !== undefined) {
    recordReceiverCall(calls, direct.allocation, { call, methods: direct.methods });
    return;
  }
  const bound = boundMethod(target);
  const wrapped =
    bound === undefined ? borrowedMethod(call, target) : applyBound(bound, writtenInputs(call));
  if (wrapped !== undefined) recordBorrowedCall(call, wrapped, calls);
}

function allocationOf(holder: Expression | undefined): NewExpression | undefined {
  const value = holder === undefined ? undefined : constantOrigin(holder);
  return value !== undefined && isNewExpression(value) ? value : undefined;
}

function sourceMethod(target: Expression | undefined): SelectedMethod | undefined {
  if (!isInstanceRead(target)) return undefined;
  const key = frameMemberName(target);
  const allocation = allocationOf(target.expression);
  if (key === undefined || allocation === undefined) return undefined;
  const methods = METHODS.get(allocation) ?? instanceMethods(allocation) ?? NO_METHODS;
  METHODS.set(allocation, methods);
  return { allocation, methods: methods.get(key) ?? [] };
}

function recordReceiverCall(
  calls: Map<NewExpression, ReceiverCall[]>,
  allocation: NewExpression,
  entry: ReceiverCall,
): void {
  if (entry.methods.length === 0) return;
  const selected = calls.get(allocation) ?? [];
  selected.push(entry);
  calls.set(allocation, selected);
}

interface BorrowedMethod {
  readonly selected: SelectedMethod;
  readonly receiver: Expression | undefined;
  readonly inputs: ConstructorInputs;
}

interface BoundMethod {
  readonly selected: SelectedMethod;
  readonly receiver: Expression | undefined;
  readonly captured: CapturedInputs;
}

/** The source supplies the function and only the wrapper supplies a dynamic receiver. */
function recordBorrowedCall(
  call: CallExpression,
  { selected: { allocation, methods }, receiver, inputs }: BorrowedMethod,
  calls: Map<NewExpression, ReceiverCall[]>,
): void {
  const actual = allocationOf(receiver);
  if (actual === allocation) {
    recordReceiverCall(calls, allocation, { call, methods, inputs });
    return;
  }
  recordReceiverCall(calls, allocation, {
    call,
    methods: methods.filter((method) => isArrowFunction(method)),
    inputs,
  });
  if (actual !== undefined) {
    recordReceiverCall(calls, actual, {
      call,
      methods: methods.filter((method) => !isArrowFunction(method)),
      inputs,
    });
  }
}

function borrowedMethod(call: CallExpression, target: Expression): BorrowedMethod | undefined {
  if (globalPathOf(target)?.join('.') === 'Reflect.apply') {
    const [source, receiver, list] = wrapperArguments(call, WRAPPER.reflect) ?? [];
    if (source === undefined || list === undefined) return undefined;
    return borrowedFrom(source, receiver, () => appliedInputs(call, list));
  }
  if (!isInstanceRead(target)) return undefined;
  const name = frameMemberName(target);
  if (name !== 'call' && name !== 'apply') return undefined;
  const supplied = wrapperArguments(call, WRAPPER[name]);
  if (supplied === undefined) return undefined;
  const [receiver, list] = supplied;
  return borrowedFrom(target.expression, receiver, () =>
    name === 'call' ? borrowedCallInputs(call) : appliedInputs(call, list),
  );
}

/** Only source-known callables need their wrapper's potentially exposed argument list read. */
function borrowedFrom(
  source: Expression,
  receiver: Expression | undefined,
  inputs: () => ConstructorInputs,
): BorrowedMethod | undefined {
  const bound = boundMethod(source);
  if (bound !== undefined) return applyBound(bound, inputs());
  const selected = borrowedSource(source);
  return selected === undefined ? undefined : { selected, receiver, inputs: inputs() };
}

function borrowedSource(source: Expression): SelectedMethod | undefined {
  const selected = sourceMethod(constantOrigin(source));
  return selected?.methods.length === 0 ? undefined : selected;
}

function boundMethod(source: Expression): BoundMethod | undefined {
  const binding = constantOrigin(source);
  if (binding === undefined || !isCallExpression(binding)) return undefined;
  const known = BOUND_METHODS.get(binding);
  if (known !== undefined) return known ?? undefined;
  const resolved = boundSource(binding);
  BOUND_METHODS.set(binding, resolved ?? null);
  return resolved;
}

/** A bound method's first receiver survives and each binder contributes its own captured arguments. */
function boundSource(binding: CallExpression): BoundMethod | undefined {
  const seen = new Set<CallExpression>();
  let target: Expression = binding;
  while (isCallExpression(target)) {
    const next = boundCallOf({ expression: target });
    if (next === undefined || seen.has(next.binding)) return undefined;
    seen.add(next.binding);
    const resolved = constantOrigin(next.source);
    if (resolved === undefined) return undefined;
    target = resolved;
  }
  const selected = borrowedSource(target);
  if (selected === undefined || !sourceKeepsNativeBind(binding)) return undefined;
  const ordered = [...seen].toReversed();
  const [first] = ordered;
  if (first === undefined) return undefined;
  return {
    selected,
    receiver: wrapperArguments(first, WRAPPER.call)?.[0],
    captured: capturedInputs(ordered),
  };
}

function applyBound(
  { selected, receiver, captured: { fixed, possible, uncertain } }: BoundMethod,
  { site, given, unknownFrom, supplied, unresolved }: ConstructorInputs,
): BorrowedMethod {
  const argumentsGiven = uncertain ? fixed : [...fixed, ...given];
  let inputs: ConstructorInputs = { site, given: argumentsGiven };
  if (uncertain || unknownFrom !== undefined) {
    const firstUnread = fixed.length + (uncertain ? 0 : (unknownFrom ?? 0));
    const present = given.filter((value) => value !== undefined);
    if (unresolved === undefined) {
      inputs = {
        ...inputs,
        unknownFrom: firstUnread,
        supplied: [...fixed, ...possible, ...(supplied ?? present)],
      };
    } else {
      const values = uncertain
        ? [...possible, ...present, ...unresolved.values]
        : unresolved.values;
      inputs = { ...inputs, unknownFrom: firstUnread, unresolved: { ...unresolved, values } };
    }
  }
  return { selected, receiver, inputs };
}

function wrapperArguments(call: CallExpression, limit: number): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, limit);
  const fixed = prefix.knownLength ?? prefix.values.length;
  if (fixed < limit && (prefix.unknown || prefix.alternatives !== undefined)) return undefined;
  return prefix.values.slice(0, fixed);
}

function borrowedCallInputs(call: CallExpression): ConstructorInputs {
  const { args, possible } = forwardedCall(call);
  const inputs = writtenInputs(call, args);
  if (possible === undefined) return inputs;
  return {
    ...inputs,
    unknownFrom: inputs.unknownFrom ?? inputs.given.length,
    supplied: [...args, ...possible],
  };
}

function appliedInputs(call: CallExpression, list: Expression | undefined): ConstructorInputs {
  if (list === undefined) return writtenInputs(call, []);
  const value = unwrapped(list);
  if (
    value.kind === SyntaxKind.NullKeyword ||
    isVoidExpression(value) ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return writtenInputs(call, []);
  const given = framedAppliedArguments(call, list);
  if (given !== undefined) return writtenInputs(call, given);
  const arrayLike = isObjectLiteralExpression(value) ? writtenArrayLike(value) : undefined;
  if (arrayLike === undefined) {
    return {
      site: call,
      given: [],
      unknownFrom: 0,
      unresolved: { values: spreadElements(list), carriers: [list] },
    };
  }
  const length = Math.min(arrayLike.length, ARRAY_LIKE_LIMIT);
  const fixed = Array.from({ length }, (_, index) => arrayLike.fields.get(String(index)));
  if (length === arrayLike.length) return { site: call, given: fixed };
  const values = presentArrayLikeEntries(arrayLike, length).map(([, entry]) => entry);
  return {
    site: call,
    given: fixed,
    unknownFrom: length,
    unresolved: { values, carriers: [] },
  };
}

function methodFields(allocation: NewExpression): readonly ObservedField[] {
  const known = EFFECTS.get(allocation);
  if (known !== undefined) return known;
  const calls = callsByReceiver(allocation.getSourceFile()).get(allocation) ?? [];
  const receiver = calls.length === 0 ? undefined : methodReceiver(allocation);
  const dataKeys = receiver === undefined ? undefined : observedOwnData(receiver);
  const found: ObservedField[] = [];
  for (const { call, methods, inputs } of calls) {
    const sites = observedCallSites(call, allocation);
    if (sites.length === 0) continue;
    const observations = sites.map((site) => {
      const order = statementSequencePoint(site) ?? null;
      return { site, order };
    });
    const fields = selectedMethodFields(call, methods, { receiver, dataKeys, inputs });
    for (const field of fields) found.push({ sites: observations, field });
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
  return selected.flatMap((method) => invokedMethodFields(method, call, seen, options));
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
