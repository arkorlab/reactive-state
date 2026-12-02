import { type CallExpression, type Expression, type Node } from 'typescript/ast';

import { arrayFromMapper } from './framed-array-from-mapper.ts';
import { reorderedArrayView } from './framed-array-reorders.ts';
import { selectedError } from './framed-array-selections.ts';
import { mapperInputs, quietCopyReceiver } from './write-array-copy-origins.ts';
import { mapperThisOrigins } from './write-array-mapper-this-origins.ts';
import { containedContext, returnedContext, shiftedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** A native reorder retains selected source mapper results at their original callback. */
export function heldByReorderedMapper(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const slot = path[0];
  if (slot === undefined || !/^(?:0|[1-9]\d*)$/u.test(slot)) return [];
  if (reorderedArrayView({ value: call, index: Number(slot) }) === undefined) return [];
  if (!quietCopyReceiver(call)) return [];
  return heldByMutatorMapper(call, path, scene, held);
}

/** A proved native mutator can retain the callback that produced its selected value. */
export function heldByMutatorMapper(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const slot = path[0];
  if (slot === undefined || !/^(?:0|[1-9]\d*)$/u.test(slot)) return [];
  const found: HeldImport[] = [];
  selectedError(
    call,
    Number(slot),
    {
      writerOrigins: true,
      mutatorResults: true,
      error: () => false,
      typed: () => false,
      projected: (mapper, view) => {
        if (
          view.element !== true ||
          view.packedRest !== undefined ||
          view.start !== undefined ||
          view.end !== undefined
        )
          return;
        const keys = view.keys ?? [];
        const context = returnedContext(shiftedContext(containedContext(scene), 1, keys.length));
        found.push(
          ...mapperThisOrigins(mapper, view.value, {
            path: [...keys, ...path.slice(1)],
            factory: arrayFromMapper(mapper) !== undefined,
            functions: mapperInputs(mapper)?.functions ?? [],
            scene: context,
            held,
          }).map((each): HeldImport => ({ ...each, fromCall: true })),
        );
      },
    },
    call,
  );
  return found;
}
