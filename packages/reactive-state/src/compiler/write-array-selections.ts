import { type CallExpression, type Expression, isCallExpression, type Node } from 'typescript/ast';

import { framedArrayReduction } from './framed-array-reductions.ts';
import { framedArrayRemoval } from './framed-array-removals.ts';
import { framedArrayAt, framedArrayFind } from './framed-array-selections.ts';
import { consumedArrayCopy, mapperInputs } from './write-array-copy-origins.ts';
import { heldByFilledMapper } from './write-array-fill-mapper.ts';
import { mapperThisOrigins } from './write-array-mapper-this-origins.ts';
import { heldByReorderedMapper } from './write-array-reorder-mapper.ts';
import {
  framedActuals,
  heldByCall,
  ofModule,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldByMapGet } from './write-map-get-origins.ts';

/** Native array selectors retain original possible values beside existing source-call origins. */

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

interface Selection {
  readonly value: Expression;
  readonly keys: readonly string[];
  readonly mapper?: CallExpression;
}

/** Original selected element nodes and member prefixes use the existing bounded selector proof. */
export function heldByArraySelection(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const selections: Selection[] = [];
  const filled: {
    readonly call: CallExpression;
    readonly index: number;
    readonly keys: readonly string[];
  }[] = [];
  const proof: Parameters<typeof framedArrayAt>[1] = {
    writerOrigins: true,
    // A formal receiver reads on from what the call a frame stands for hands it.
    sources: (view) => framedActuals(view.value, scene),
    error: (value, keys = []) => {
      selections.push({ value, keys });
      return false;
    },
    typed: () => false,
    own: (view): undefined => {
      if (
        isCallExpression(view.value) &&
        view.index !== undefined &&
        Number.isSafeInteger(view.index) &&
        view.index >= 0
      )
        filled.push({ call: view.value, index: view.index, keys: view.keys ?? [] });
    },
    projected: (mapper, view) => {
      if (
        view.element === true &&
        view.packedRest === undefined &&
        view.start === undefined &&
        view.end === undefined
      )
        selections.push({ value: view.value, keys: view.keys ?? [], mapper });
    },
  };
  const selected =
    framedArrayAt(call, proof) ??
    framedArrayFind(call, proof) ??
    framedArrayRemoval(call, proof) ??
    framedArrayReduction(call, proof);
  if (selected === undefined)
    return [
      ...heldByMapGet(call, path, scene, held),
      ...heldByReorderedMapper(call, path, scene, held),
      ...heldByFilledMapper(call, path, scene, held),
    ];
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const retained = selections.flatMap(({ value, keys, mapper }) => {
    const context = returnedContext(shiftedContext(scene, 0, keys.length));
    const mapped =
      mapper === undefined
        ? []
        : mapperThisOrigins(mapper, value, {
            path: [...keys, ...by],
            factory: false,
            functions: mapperInputs(mapper)?.functions ?? [],
            scene: context,
            held,
          });
    const found = ofModule([...held(value, [...keys, ...by], context), ...mapped], value, call);
    return found.map((each): HeldImport => {
      const origin: HeldImport = { ...each, fromCall: true };
      return origin;
    });
  });
  const filledOrigins = filled.flatMap(({ call: fill, index, keys }) => {
    const context = returnedContext(shiftedContext(scene, 0, keys.length + 1));
    return heldByFilledMapper(fill, [String(index), ...keys, ...by], context, held);
  });
  return [...prior, ...retained, ...filledOrigins, ...consumedArrayCopy(call, path, scene, held)];
}
