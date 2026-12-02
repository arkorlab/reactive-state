import { type Expression, type Node } from 'typescript/ast';

import type { returnedContext } from './write-call-returns.ts';
import { heldByEventPayload } from './write-custom-event-detail.ts';
import { heldByFormDataRead } from './write-form-data-entries.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldBySetEntrySelection } from './write-set-entry-selection.ts';
import { heldByStreamRead } from './write-stream-read-origins.ts';
import { heldByWeakRef } from './write-weak-ref-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** Preserve event, stream, Set and WeakRef origin queries in their order, then FormData reads. */
export function heldByRetainedNative(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  return [
    ...heldByEventPayload(value, path, scene, held),
    ...heldByStreamRead(value, path, scene, held),
    ...heldBySetEntrySelection(value, path, scene, held),
    ...heldByWeakRef(value, path, scene, held),
    ...heldByFormDataRead(value, path, scene, held),
  ];
}
