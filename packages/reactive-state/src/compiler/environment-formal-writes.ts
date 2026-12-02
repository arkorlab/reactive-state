import {
  type CallExpression,
  type Expression,
  isBinaryExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isVariableDeclaration,
  type Node,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { environmentAsyncCallbackInputs } from './environment-async-callback-inputs.ts';
import { eventSourceCalls } from './event-parameter-inputs.ts';
import { framedEnvironmentArrayCallbackError } from './framed-array-callback-errors.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedFactoryArguments, framedParameterInputs } from './framed-factory-arguments.ts';
import { framedFactoryCall } from './framed-factory-calls.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedParameterWrites } from './framed-parameter-writes.ts';
import { framedLocalCallable } from './framed-values.ts';
import { framedWrittenTargets } from './framed-written-targets.ts';
import type { Keys } from './write-assignments.ts';

const LIMIT = 2048;
const NO_TYPES: ReadonlySet<string> = new Set();

/** A source-known formal writing its actual native environment retains the caller's original value. */
export function environmentFormalWrite(
  node: Node,
  target: Node,
  isEnvironment: (value: Node) => boolean,
): boolean {
  if (
    isIdentifier(target) &&
    isBinaryExpression(node) &&
    framedWrittenTargets(node).includes(target)
  )
    return false;
  let current = target;
  const keys: (string | undefined)[] = [];
  while (isExpression(current)) {
    current = unwrapped(current);
    if (isIdentifier(current) && formalEnvironment(current, node, isEnvironment, keys)) return true;
    if (!isPropertyAccessExpression(current) && !isElementAccessExpression(current)) break;
    keys.unshift(frameMemberName(current));
    current = current.expression;
  }
  return false;
}

/** Original aliases and formal actuals form a bounded worklist at their own read points. */
function formalEnvironment(
  name: Expression,
  point: Node,
  isEnvironment: (value: Node) => boolean,
  keys: Keys,
): boolean {
  const pending: { value: Expression; point: Node }[] = [{ value: name, point }];
  const seen = new Set<Node>();
  while (pending.length > 0) {
    if (seen.size >= LIMIT) return true;
    const next = pending.pop();
    if (next === undefined || seen.has(next.value)) continue;
    seen.add(next.value);
    if (selectedEnvironment(next.value, next.point, { keys: [], path: keys }, isEnvironment))
      return true;
    const value = unwrapped(next.value);
    if (!isIdentifier(value)) continue;
    const declared = frameDeclarationOf(value);
    if (declared === undefined) continue;
    if (
      isParameterDeclaration(declared) &&
      isAnswering(declared.parent) &&
      framedParameterWrites(declared.parent, declared, next.point).definite === undefined &&
      callbackEnvironment(value, next.point, keys, isEnvironment)
    )
      return true;
    const values = originValues(value, declared, next.point);
    pending.push(...values.map((each) => ({ value: each, point: each })));
  }
  return false;
}

/** Selected callback elements retain their original field path at the write's read point. */
function callbackEnvironment(
  name: Expression,
  point: Node,
  path: Keys,
  isEnvironment: (value: Node) => boolean,
): boolean {
  if (!isIdentifier(name)) return false;
  return framedEnvironmentArrayCallbackError(
    name,
    false,
    NO_TYPES,
    (value, _made, keys = [], awaited = false) => {
      const inputs = environmentAsyncCallbackInputs(value, awaited);
      return (
        inputs === undefined ||
        inputs.some((input) => selectedEnvironment(input, point, { keys, path }, isEnvironment))
      );
    },
  );
}

/** Each selected prefix retains its source. An unread key can select any written member there. */
function selectedEnvironment(
  value: Expression,
  point: Node,
  paths: { readonly keys: readonly string[]; readonly path: Keys },
  isEnvironment: (value: Node) => boolean,
): boolean {
  let sources: readonly Expression[] = [value];
  let keys = [...paths.keys];
  for (const key of paths.path) {
    if (environmentAt(sources, keys, point, isEnvironment)) return true;
    if (key !== undefined) {
      keys.push(key);
      continue;
    }
    const members = selectThroughFormals(sources, keys, point, framedSelectedMembers);
    if (members === undefined) return true;
    sources = members;
    keys = [];
  }
  return environmentAt(sources, keys, point, isEnvironment);
}

/** Whether a written path reaches an environment value from one of the possible sources. */
function environmentAt(
  sources: readonly Expression[],
  keys: readonly string[],
  point: Node,
  isEnvironment: (value: Node) => boolean,
): boolean {
  const selected = selectThroughFormals(sources, keys, point, framedSelectedValues);
  return selected === undefined || selected.some((each) => isEnvironment(each));
}

/** Select members at their written read points, including paths through forwarded formals. */
function selectThroughFormals(
  sources: readonly Expression[],
  keys: readonly string[],
  point: Node,
  select: typeof framedSelectedValues,
): readonly Expression[] | undefined {
  const members = new Set<Expression>();
  const pending = sources.map((value) => ({ value, keys, point }));
  let reads = 0;
  for (let read = pending.pop(); read !== undefined; read = pending.pop()) {
    for (const selected of select(read.value, read.keys, read.point)) {
      reads += 1;
      if (reads >= LIMIT) return undefined;
      if (selected.keys.length === 0) {
        members.add(selected.value);
        continue;
      }
      const actuals = memberArguments(selected.value);
      if (pending.length + actuals.length >= LIMIT) return undefined;
      for (const value of actuals) pending.push({ value, keys: selected.keys, point: value });
    }
  }
  return [...members];
}

/** An unread prefix of a forwarded formal is selected again at its original actual. */
function memberArguments(source: Expression): readonly Expression[] {
  const value = unwrapped(source);
  if (!isIdentifier(value)) return [];
  const declared = frameDeclarationOf(value);
  return declared !== undefined && isParameterDeclaration(declared)
    ? originValues(value, declared, value)
    : [];
}

/** A definite preceding parameter write replaces its input; local aliases retain their held values at the original read. */
function originValues(name: Expression, declared: Node, point: Node): readonly Expression[] {
  if (isVariableDeclaration(declared) && isIdentifier(name)) {
    const selected = framedHeldValues(name, [], point);
    if (selected === undefined) return [];
    return [selected.initial, ...selected.held].flatMap((value) =>
      value?.keys.length === 0 ? [value.value] : [],
    );
  }
  if (!isParameterDeclaration(declared) || !isAnswering(declared.parent)) return [];
  const writes = framedParameterWrites(declared.parent, declared, point);
  if (writes.definite !== undefined) return [writes.definite];
  return [...writes.values, ...formalInputs(name, declared.parent)];
}

/** The original callable's actual arguments are available even when its body returns nothing. */
function formalInputs(name: Expression, fn: Answering): readonly Expression[] {
  const values: Expression[] = [];
  for (const call of eventSourceCalls(name.getSourceFile())) {
    const frame = framedFactoryCall(
      call,
      (value) => framedLocalCallable(value, frameDeclarationOf),
      frameDeclarationOf,
    );
    if (frame?.fn !== fn) continue;
    const selected = destructuredInputs(name, call, frame);
    if (selected !== undefined) {
      values.push(...selected);
      continue;
    }
    values.push(
      ...framedFactoryArguments(name, call, frame.fn, {
        resolve: frameDeclarationOf,
        given: frame.given,
        laterSpreadPositions: true,
      }),
    );
  }
  return values.filter((value) => value !== name);
}

/** A destructured formal selects its original actual before a write-member path is read. */
function destructuredInputs(
  name: Expression,
  call: CallExpression,
  frame: NonNullable<ReturnType<typeof framedFactoryCall>>,
): readonly Expression[] | undefined {
  if (!isIdentifier(name)) return undefined;
  const selected = frameBindingOf(name);
  if (selected === undefined || selected.keys.length === 0) return undefined;
  if (!isParameterDeclaration(selected.binding)) return undefined;
  const inputs = framedParameterInputs(call, frame.fn, selected.binding, frame.given) ?? [];
  return inputs.flatMap((input) => {
    return framedSelectedValues(input, selected.keys, call)
      .filter((each) => each.keys.length === 0)
      .map((each) => each.value);
  });
}
