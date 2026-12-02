import { type CallExpression, type Expression, isSpreadElement, type Node } from 'typescript/ast';

import { functionSources } from './cross-functions.ts';
import { trySpreadCallbacks } from './promise-try-spread-callbacks.ts';
import {
  callableAnswers,
  containedContext,
  elementContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const TRY: ReadonlySet<string> = new Set(['Promise.try']);

/** Awaited native Promise.try adopts source-known callback answers and their actual inputs. */
export function heldByPromiseTry(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const inputs = nativePrefixArguments(call, TRY, Infinity);
  const callback = inputs?.[0] ?? nativePrefixArguments(call, TRY, 1)?.[0];
  const candidates = callback === undefined ? trySpreadCallbacks(call) : [callback];
  if (candidates.length === 0) return [];
  const given = inputs?.slice(1) ?? [];
  const sources = candidates.map((candidate) => functionSources(candidate));
  const direct = sources
    .flatMap((source) => source.functions)
    .flatMap((fn) => {
      return callableAnswers(fn, true).flatMap((answer) => {
        return [
          ...held(answer, path, returnedContext(scene)),
          ...returnedArguments(
            fn,
            answer,
            { call, borrowed: false, given },
            {
              path,
              elements: scene.elements === true,
            },
          ).flatMap(({ value, path: prefix, consumed = 0, contained }) => {
            const selected = shiftedContext(scene, consumed, prefix.length);
            return held(
              value,
              [...prefix, ...path.slice(consumed)],
              returnedContext(contained === true ? containedContext(selected) : selected),
            );
          }),
        ];
      });
    });
  const imported = sources
    .flatMap((source) => source.imports)
    .map((each): HeldImport => {
      return {
        ...each,
        returned: path,
        returnCall: { call, borrowed: false, given },
        ...(scene.elements === true && { returnedElements: true as const }),
        ...((scene.awaitedAt?.length ?? 0) > 0 && { awaitedAt: scene.awaitedAt }),
      };
    });
  const uncertain =
    inputs === undefined
      ? call.arguments.flatMap((argument) => {
          return isSpreadElement(argument)
            ? held(argument.expression, path, returnedContext(elementContext(scene, true)))
            : held(argument, path, returnedContext(scene));
        })
      : [];
  return [...direct, ...imported, ...uncertain].map((each) => asCallOrigin(each));
}

/** Each source came from an invoked Promise.try callback. */
function asCallOrigin(each: HeldImport): HeldImport {
  return { ...each, fromCall: true };
}
