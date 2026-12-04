import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isOmittedExpression,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

import { framedWrittenArray } from './framed-array-factories.ts';
import { retainedFillReceiver } from './framed-array-fill-views.ts';
import { mappedCall } from './framed-array-projections.ts';
import { mapperInputs, quietCopyReceiver } from './write-array-copy-origins.ts';
import { mapperThisOrigins } from './write-array-mapper-this-origins.ts';
import { heldByMutatorMapper } from './write-array-reorder-mapper.ts';
import { callableAnswers, type returnedContext, shiftedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** A selected position not definitely replaced may keep its original mapper result. */
export function heldByFilledMapper(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const slot = path[0];
  if (slot === undefined || !/^(?:0|[1-9]\d*)$/u.test(slot)) return [];
  const receiver = retainedFillReceiver(call, Number(slot), mappedLength);
  if (receiver === undefined || !quietCopyReceiver(call)) return [];
  const prior = heldByMutatorMapper(call, path, scene, held);
  if (!isCallExpression(receiver)) return prior;
  const mapping = mappedCall(receiver);
  if (mapping?.method !== 'map') return prior;
  const input = mappedArray(mapping.receiver);
  const element = input?.elements[Number(slot)];
  if (element === undefined || isOmittedExpression(element)) return prior;
  const functions = mapperInputs(receiver)?.functions ?? [];
  const selected = shiftedContext(scene, 1);
  const mapped = functions.flatMap((fn) => {
    return callableAnswers(fn).flatMap((answer) => {
      return mapperThisOrigins(receiver, answer, {
        path: path.slice(1),
        factory: false,
        functions: [fn],
        scene: selected,
        mappedSlot: true,
        held,
      });
    });
  });
  return [...prior, ...mapped];
}

/** Map keeps the source length, including vacant positions, on a fresh native output. */
function mappedLength(receiver: Expression): number | undefined {
  if (!isCallExpression(receiver)) return undefined;
  const mapping = mappedCall(receiver);
  return mapping?.method === 'map' ? mappedArray(mapping.receiver)?.elements.length : undefined;
}

/** A fixed literal exposes a trustworthy mapper input length and selected element. */
function mappedArray(receiver: Expression): ReturnType<typeof framedWrittenArray> {
  const input = framedWrittenArray(receiver, true);
  return input?.elements.some((each) => isSpreadElement(each)) === false ? input : undefined;
}
