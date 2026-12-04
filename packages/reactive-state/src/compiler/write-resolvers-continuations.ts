import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isConditionalExpression,
  isFunctionExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import {
  withResolversInputs,
  withResolversPromise,
  withResolversRejections,
} from './multipart-with-resolvers.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import {
  callableAnswers,
  containedContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { returnedArguments } from './write-return-arguments.ts';
import { thenableSettlementInputs } from './write-thenable-settlements.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** Awaited continuation handlers may return a source-known retained holder. */
export function heldByResolversContinuation(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return [];
  const name = frameMemberName(method);
  if (name !== 'then' && name !== 'catch' && name !== 'finally') return [];
  const thenable = thenableSettlementInputs(method.expression);
  if (
    !withResolversPromise(method.expression) &&
    thenable.fulfilled.length === 0 &&
    thenable.rejected.length === 0
  )
    return [];
  const first = nativeArgumentAt(call, call.arguments, 0);
  const fulfilled = [...withResolversInputs(method.expression), ...thenable.fulfilled];
  const rejected =
    name === 'finally' ? [] : [...withResolversRejections(method.expression), ...thenable.rejected];
  const forwards =
    name !== 'then' || first.length === 0 || first.some((handler) => absentHandler(handler));
  const retained = forwards
    ? fulfilled.flatMap((input) => held(input, path, returnedContext(scene)))
    : [];
  if (name === 'finally') return retained;
  const selected = first.map((value) => {
    return {
      value,
      inputs: name === 'catch' ? rejected : fulfilled,
    };
  });
  if (name === 'then')
    for (const value of nativeArgumentAt(call, call.arguments, 1))
      selected.push({ value, inputs: rejected });
  const handlersHeld = selected.flatMap(({ value: handler, inputs }) => {
    const sources = functionSources(handler);
    const direct = sources.functions.flatMap((fn) => {
      return callableAnswers(fn, true).flatMap((answer) => {
        return [
          ...held(answer, path, returnedContext(scene)),
          ...inputs.flatMap((input) =>
            forwardedInput(fn, answer, input, { call, path, scene, held }),
          ),
        ];
      });
    });
    const frames = inputs.length > 0 ? inputs.map((input) => [input]) : [[]];
    const imported = sources.imports.flatMap((each) => {
      return frames.map((given): HeldImport => {
        return {
          ...each,
          returned: path,
          returnCall: { call, borrowed: false, given },
          ...((scene.awaitedAt?.length ?? 0) > 0 && { awaitedAt: scene.awaitedAt }),
        };
      });
    });
    return [...direct, ...imported].map((each): HeldImport => ({ ...each, fromCall: true }));
  });
  return [...retained, ...handlersHeld];
}

/** Unknown or non-callable fulfillment handlers may keep their native input. */
function absentHandler(value: Expression): boolean {
  const pending: Expression[] = [value];
  const seen = new Set<Expression>();
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const selected = framedQuietSource(unwrapped(current));
    if (selected === undefined) return true;
    if (seen.has(selected)) return true;
    seen.add(selected);
    if (isConditionalExpression(selected)) {
      pending.push(selected.whenTrue, selected.whenFalse);
      continue;
    }
    if (isArrowFunction(selected) || isFunctionExpression(selected)) continue;
    return true;
  }
  return false;
}

/** A callback formal may retain its original resolved holder and member path. */
function forwardedInput(
  fn: Node,
  answer: Expression,
  input: Expression,
  context: {
    readonly call: CallExpression;
    readonly path: readonly string[];
    readonly scene: Scene;
    readonly held: Hold;
  },
): readonly HeldImport[] {
  const { call, path, scene, held } = context;
  return returnedArguments(fn, answer, { call, borrowed: false, given: [input] }, { path }).flatMap(
    ({ value, path: prefix, consumed = 0, contained }) => {
      const selected = shiftedContext(scene, consumed, prefix.length);
      const source = returnedContext(contained === true ? containedContext(selected) : selected);
      return held(value, [...prefix, ...path.slice(consumed)], source);
    },
  );
}
