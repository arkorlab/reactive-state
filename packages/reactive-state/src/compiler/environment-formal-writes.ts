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
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { framedFactoryCall } from './framed-factory-calls.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedParameterWrites } from './framed-parameter-writes.ts';
import { framedLocalCallable } from './framed-values.ts';

const LIMIT = 2048;
const NO_TYPES: ReadonlySet<string> = new Set();

/** A source-known formal writing its actual native environment retains the caller's original value. */
export function environmentFormalWrite(
  node: Node,
  target: Node,
  isEnvironment: (value: Node) => boolean,
): boolean {
  if (isBinaryExpression(node) && node.left === target && isIdentifier(target)) return false;
  let current = target;
  const keys: string[] = [];
  while (isExpression(current)) {
    if (isIdentifier(current) && formalEnvironment(current, node, isEnvironment, keys)) return true;
    if (!isPropertyAccessExpression(current) && !isElementAccessExpression(current)) break;
    const key = frameMemberName(current);
    if (key === undefined) keys.length = 0;
    else keys.unshift(key);
    current = current.expression;
  }
  return false;
}

/** Original aliases and formal actuals form a bounded worklist at their own read points. */
function formalEnvironment(
  name: Expression,
  point: Node,
  isEnvironment: (value: Node) => boolean,
  keys: readonly string[],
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
  path: readonly string[],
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

/** Every selected prefix keeps the original actual value and the point that read it. */
function selectedEnvironment(
  value: Expression,
  point: Node,
  paths: { readonly keys: readonly string[]; readonly path: readonly string[] },
  isEnvironment: (value: Node) => boolean,
): boolean {
  for (let end = 0; end <= paths.path.length; end += 1) {
    const selected = framedSelectedValues(
      value,
      [...paths.keys, ...paths.path.slice(0, end)],
      point,
    );
    if (selected.some((each) => each.keys.length === 0 && isEnvironment(each.value))) return true;
  }
  return false;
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
  const parameters = frame.fn.parameters.filter(
    (parameter) => !isIdentifier(parameter.name) || parameter.name.text !== 'this',
  );
  const index = parameters.indexOf(selected.binding as (typeof parameters)[number]);
  if (index === -1 || frame.given === null) return [];
  const prefix = framedArgumentPrefix(call, frame.given, index + 1);
  const actual = prefix.values[index];
  if (actual === undefined || prefix.unknown || prefix.alternatives !== undefined) return [];
  return framedSelectedValues(actual, selected.keys, call)
    .filter((each) => each.keys.length === 0)
    .map((each) => each.value);
}
