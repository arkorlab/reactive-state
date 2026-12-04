import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isExpression,
  isIdentifier,
  type Identifier,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedListedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { constantValue } from './numbers.ts';
import { receiverSources } from './receiver-sources.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const DEFINE: ReadonlySet<string> = new Set(['Object.defineProperty', 'Reflect.defineProperty']);
const DEFINES: ReadonlySet<string> = new Set(['Object.defineProperties']);
const DEFINE_ARGS = 3;
const ASSIGN: ReadonlySet<string> = new Set(['Object.assign']);

/** Native descriptor definitions can supply a source-written instance field. */
export function constructorDescriptorInputs(
  call: CallExpression,
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  const direct = nativePrefixArguments(call, DEFINE, DEFINE_ARGS);
  if (direct !== undefined) return directDescriptor(call, direct, keys);
  const many = nativePrefixArguments(call, DEFINES, 2);
  if (many?.[0] === undefined || unwrapped(many[0]).kind !== SyntaxKind.ThisKeyword) return [];
  const descriptors = many[1];
  if (descriptors === undefined) return [];
  const [name, ...rest] = keys;
  const unlisted: AssignedFrameSource[] = [];
  const choices =
    name === undefined
      ? framedListedMembers(descriptors, [], call, unlisted)
      : framedSelectedValues(descriptors, [name], call);
  return [
    ...unlisted.map((source) => source.value),
    ...choices.flatMap((each) =>
      each.keys.length === 0 ? descriptorInputs(each.value, rest, call) : [each.value],
    ),
  ];
}

/** A known different property cannot supply this selected field. */
function directDescriptor(
  call: CallExpression,
  args: readonly Expression[],
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  const [target, name, descriptor] = args;
  if (
    target === undefined ||
    name === undefined ||
    descriptor === undefined ||
    unwrapped(target).kind !== SyntaxKind.ThisKeyword
  )
    return [];
  const selected = keys[0];
  const written = constantValue(name);
  if (selected !== undefined && written !== undefined && selected !== String(written)) return [];
  return descriptorInputs(descriptor, keys.slice(1), call);
}

/** Data descriptor values and source-known getter results are possible field inputs. */
function descriptorInputs(
  descriptor: Expression,
  rest: readonly (string | undefined)[],
  call: CallExpression,
): readonly Expression[] {
  const pending: Expression[] = [descriptor];
  const seen = new Set<Expression>();
  const result: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    result.push(...descriptorValueInputs(value, rest, call));
    if (isIdentifier(value)) pending.push(...descriptorAliases(value));
    if (isCallExpression(value)) {
      const args = nativePrefixArguments(value, ASSIGN, Infinity);
      if (args !== undefined) pending.push(...args);
    }
  }
  return result;
}

/** Whole variable aliases and source-written reassignments retain descriptor origins. */
function descriptorAliases(value: Identifier): readonly Expression[] {
  const binding = frameBindingOf(value);
  if (binding?.keys.length !== 0 || !isVariableDeclaration(binding.binding)) return [];
  const initial = binding.binding.initializer;
  const assigned = framedAssignedSources(value)
    .filter((each) => each.keys.length === 0)
    .map((each) => each.value);
  return initial === undefined ? assigned : [initial, ...assigned];
}

/** Every source of a native assignment can contribute the descriptor's fields. */
function descriptorValueInputs(
  descriptor: Expression,
  rest: readonly (string | undefined)[],
  call: CallExpression,
): readonly Expression[] {
  const direct = receiverSources(descriptor, ['value', ...rest]).filter(isExpression);
  const written = framedSelectedValues(descriptor, ['value'], call)
    .filter((each) => each.keys.length === 0)
    .flatMap((each) =>
      rest.length === 0 ? [each.value] : receiverSources(each.value, rest).filter(isExpression),
    );
  const getters = functionSources(descriptor, ['get']).functions.flatMap((fn) =>
    callableAnswers(fn),
  );
  const answers = getters.flatMap((answer) =>
    rest.length === 0 ? [answer] : receiverSources(answer, rest).filter(isExpression),
  );
  return [...direct, ...written, ...answers];
}
