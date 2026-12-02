import {
  type CallExpression,
  type Expression,
  type Identifier,
  type ParameterDeclaration,
  isCallExpression,
  SyntaxKind,
  isElementAccessExpression,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isMethodDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { nativePromiseReceiver } from './event-promise-then-answers.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { takenApart } from './write-binding-paths.ts';
import { callableAnswers } from './write-call-returns.ts';
import { declaringOf, type Keys } from './write-declarations.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const LIMIT = { receivers: 2048, bindArguments: 3 } as const;
const THEN = new Set(['Promise.prototype.then']);
const CATCH = new Set(['Promise.prototype.catch']);
const APPLY = new Set(['Reflect.apply']);

interface Forwarded {
  readonly value: Expression;
  readonly keys: Keys;
  readonly rejection?: boolean;
  readonly overflow?: boolean;
}

/** A source-written then callback can return its receiver's fulfilled value or selected member. */
export function continuationForwarded(
  call: CallExpression,
  selected?: Keys,
  options?: {
    readonly unwrap?: (value: Expression) => Expression;
    readonly unwrapSelected?: (value: Expression) => Expression;
    readonly receiverProof?: (value: Expression) => boolean;
  },
): readonly Forwarded[] {
  const frame = continuationFrame(call);
  const receiverProof = options?.receiverProof ?? possibleReceiver;
  if (frame === undefined || !receiverProof(frame.receiver)) return [];
  const handlers =
    frame.method === 'catch'
      ? [{ value: frame.handlers[0], rejection: true }]
      : [
          { value: frame.handlers[0], rejection: false },
          { value: frame.handlers[1], rejection: true },
        ];
  return handlers.flatMap(({ value, rejection }) => {
    if (value === undefined) return [];
    return functionSources(value).functions.flatMap((fn) => {
      if (!isAnswering(fn)) return [];
      const parameter = fn.parameters.find(
        (each) => !isIdentifier(each.name) || each.name.text !== 'this',
      );
      if (parameter === undefined) return [];
      return callableAnswers(fn, true).flatMap((answer) => {
        const choices =
          selected === undefined
            ? [{ value: answer, keys: [] }]
            : selectedAnswers(options?.unwrap?.(answer) ?? answer, selected, call);
        if (choices === undefined) return [{ value: call, keys: [], overflow: true }];
        return selectedForwarded(choices, parameter, {
          receiver: frame.receiver,
          rejection,
          unwrap: options?.unwrapSelected,
        });
      });
    });
  });
}

/** Source-known native borrowed calls preserve their receiver and fixed handler positions. */
export function borrowedContinuation(call: CallExpression):
  | {
      readonly receiver: Expression;
      readonly method: 'then' | 'catch';
      readonly handlers: readonly Expression[];
    }
  | undefined {
  const nested = boundContinuation(call);
  if (nested !== undefined) return nested;
  const then = nativePrefixArguments(call, THEN, 2);
  const caught = then === undefined ? nativePrefixArguments(call, CATCH, 1) : undefined;
  const handlers = then ?? caught;
  if (handlers === undefined) return undefined;
  const callee = unwrapped(call.expression);
  const bound = boundCallOf(call);
  let receiver: Expression | undefined;
  if (bound !== undefined)
    receiver = framedArgumentPrefix(bound.binding, bound.binding.arguments, 1).values[0];
  else if (framedNativeConstructor(callee, APPLY))
    receiver = framedArgumentPrefix(call, call.arguments, 2).values[1];
  else receiver = framedArgumentPrefix(call, call.arguments, 1).values[0];
  return receiver === undefined
    ? undefined
    : { receiver, method: then === undefined ? 'catch' : 'then', handlers };
}

/** Each nested bind retains the first receiver and captured handlers in invocation order. */
function boundContinuation(call: CallExpression):
  | {
      readonly receiver: Expression;
      readonly method: 'then' | 'catch';
      readonly handlers: readonly Expression[];
    }
  | undefined {
  let current = call.expression;
  const seen = new Set<Expression>();
  const captured: Expression[] = [];
  for (;;) {
    const bound = boundCallOf({ expression: current });
    if (bound === undefined || seen.has(bound.binding)) return undefined;
    seen.add(bound.binding);
    const prefix = framedArgumentPrefix(
      bound.binding,
      bound.binding.arguments,
      LIMIT.bindArguments,
    );
    if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
    captured.unshift(...prefix.values.slice(1));
    const method = borrowedMethod(bound.source);
    if (method !== undefined) {
      const receiver = prefix.values[0];
      if (receiver === undefined) return undefined;
      const given = framedArgumentPrefix(call, call.arguments, 2);
      if (given.unknown || (given.alternatives?.length ?? 0) > 0) return undefined;
      return { receiver, method, handlers: [...captured, ...given.values].slice(0, 2) };
    }
    current = bound.source;
  }
}

/** A source-known native continuation keeps its method identity. */
function borrowedMethod(value: Expression): 'then' | 'catch' | undefined {
  if (framedNativeConstructor(value, THEN)) return 'then';
  if (framedNativeConstructor(value, CATCH)) return 'catch';
  return undefined;
}

/** Direct and borrowed native continuations retain the same original callback positions. */
function continuationFrame(call: CallExpression):
  | {
      readonly receiver: Expression;
      readonly method: 'then' | 'catch';
      readonly handlers: readonly Expression[];
    }
  | undefined {
  const member = unwrapped(call.expression);
  if (isPropertyAccessExpression(member) || isElementAccessExpression(member)) {
    const method = frameMemberName(member);
    if (method === 'then' || method === 'catch')
      return {
        receiver: member.expression,
        method,
        handlers: framedArgumentPrefix(call, call.arguments, 2).values,
      };
  }
  return borrowedContinuation(call);
}

/** Restore the receiver and append any unresolved selected keys. */
function selectedForwarded(
  choices: readonly Forwarded[],
  parameter: ParameterDeclaration,
  context: {
    readonly receiver: Expression;
    readonly rejection: boolean;
    readonly unwrap: ((value: Expression) => Expression) | undefined;
  },
): readonly Forwarded[] {
  const found: Forwarded[] = [];
  for (const choice of choices) {
    const value = context.unwrap?.(choice.value) ?? choice.value;
    const answers = forwardedAnswer(value, parameter, context.receiver, context.rejection);
    for (const forwarded of answers)
      found.push({ ...forwarded, keys: [...forwarded.keys, ...choice.keys] });
  }
  return found;
}

/** Select known and unknown callback answer members, bounding alternative paths. */
function selectedAnswers(
  answer: Expression,
  keys: Keys,
  point: Expression,
): readonly Forwarded[] | undefined {
  let values: Forwarded[] = [{ value: answer, keys: [] }];
  for (const key of keys) {
    const next: Forwarded[] = [];
    for (const value of values) {
      const candidates =
        key === undefined
          ? framedSelectedMembers(value.value, [], point)
          : framedSelectedValues(value.value, [key], point);
      for (const candidate of candidates) {
        if (next.length >= LIMIT.receivers) return undefined;
        next.push({ value: candidate.value, keys: [...value.keys, ...candidate.keys] });
      }
    }
    values = next;
  }
  return values;
}

/** Written aliases and selected members may retain an original native Promise receiver. */
function possibleReceiver(value: Expression): boolean {
  const pending = [value];
  const seen = new Set<Expression>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) break;
    const source = unwrapped(current);
    if (seen.has(source)) continue;
    seen.add(source);
    if (seen.size > LIMIT.receivers) return true;
    if (nativePromiseReceiver(source) || asyncReceiver(source)) return true;
    if (isIdentifier(source)) pending.push(...receiverAliases(source));
    else if (isPropertyAccessExpression(source) || isElementAccessExpression(source)) {
      const selected = membersOff(source, []);
      pending.push(...receiverSelection(selected.of, selected.keys));
    }
  }
  return false;
}

/** A source-known async function call also creates a native Promise receiver. */
function asyncReceiver(source: Expression): boolean {
  if (!isCallExpression(source)) return false;
  return functionSources(source.expression).functions.some((fn) => {
    return (
      isAnswering(fn) &&
      ((!isFunctionDeclaration(fn) && !isFunctionExpression(fn) && !isMethodDeclaration(fn)) ||
        fn.asteriskToken === undefined) &&
      fn.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true
    );
  });
}

/** Source-written initializers and assignments retain possible receiver values. */
function receiverAliases(source: Identifier): readonly Expression[] {
  const values: Expression[] = [];
  const selected = frameBindingOf(source);
  if (
    selected !== undefined &&
    isVariableDeclaration(selected.binding) &&
    selected.binding.initializer !== undefined
  )
    values.push(...receiverSelection(selected.binding.initializer, selected.keys));
  for (const assigned of framedAssignedSources(source))
    values.push(...receiverSelection(assigned.value, assigned.keys));
  return values;
}

/** A selected receiver path retains its visible original sources. */
function receiverSelection(value: Expression, keys: Keys): readonly Expression[] {
  return keys.length === 0 ? [value] : receiverSources(value, keys).filter(isExpression);
}

/** An immutable lexical alias retains its callback parameter and selected member path. */
function forwardedAnswer(
  answer: Expression,
  parameter: ParameterDeclaration,
  receiver: Expression,
  rejection: boolean,
): readonly Forwarded[] {
  let value = answer;
  let keys: Keys = [];
  const seen = new Set<Expression>();
  while (!seen.has(value)) {
    seen.add(value);
    const selected = membersOff(value, []);
    keys = [...selected.keys, ...keys];
    if (!isIdentifier(selected.of)) return [];
    if (declaringOf(selected.of)?.variable === parameter) {
      return forwardedParameter(parameter, selected.of.text, { value: receiver, rejection }, keys);
    }
    const binding = frameBindingOf(selected.of);
    if (
      binding === undefined ||
      !isVariableDeclaration(binding.binding) ||
      binding.binding.initializer === undefined
    )
      return [];
    keys = [...binding.keys, ...keys];
    value = binding.binding.initializer;
  }
  return [];
}

/** Destructuring and parameter defaults remain possible fulfillment inputs. */
function forwardedParameter(
  parameter: ParameterDeclaration,
  name: string,
  receiver: { readonly value: Expression; readonly rejection: boolean },
  keys: Keys,
): readonly Forwarded[] {
  const binding = takenApart(parameter.name, name);
  const selected = [...binding.keys, ...keys];
  const values: Forwarded[] = [{ ...receiver, keys: selected }];
  if (parameter.initializer !== undefined)
    values.push({ value: parameter.initializer, keys: selected });
  for (const fallback of binding.defaults)
    values.push({ value: fallback.value, keys: [...fallback.keys, ...keys] });
  return values;
}
