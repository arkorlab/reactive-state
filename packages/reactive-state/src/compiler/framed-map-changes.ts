import type { CallExpression } from 'typescript/ast';

import {
  framedInstalledMethods,
  framedMutatorsInstalled,
  framedReceiverInstalled,
  type InstalledMethod,
} from './framed-collection-prototypes.ts';
import { framedDeclaredAdmitted } from './framed-declared-collections.ts';
import { framedMethodsWritten } from './framed-iteration-writes.ts';
import { type MapReading, mapKinds } from './framed-map-readings.ts';
import { framedUnreadInput } from './framed-unread-inputs.ts';

/**
 * The scope `unseenChange` reads writes of the get itself in, on the Map; what a plain own get or
 * set does with the Map, the reader reads with it.
 */
const GETTER_SCOPE = {
  members: new Set(['__proto__', 'get']),
  attributed: new Set(['get', 'set']),
};
/** The scope `unseenChange` reads writes of a mutator in, on the Map. */
const MUTATOR_SCOPE = {
  members: new Set(['clear', 'delete', 'set']),
  attributed: new Set(['set']),
};

/**
 * What a replacement the reader cannot read may change. `'getter'`, the get itself: a write of it
 * or of the Map's prototype on the Map, or a use that hands the Map on (`framedMethodsWritten`);
 * for a definite own get, also a prototype method that may write the Map's own members when
 * called on it (`framedReceiverInstalled`). `'contents'`, what the Map holds alone: a mutator the
 * prototype may be given (`framedMutatorsInstalled`) or the Map's own replaced unseen, a plain own
 * set, which the reader reads itself, excepted. When in doubt, the getter.
 */
export function unseenChange(
  call: CallExpression,
  selected: MapReading,
  definite: boolean,
): 'contents' | 'getter' | undefined {
  const file = call.getSourceFile();
  const kinds = mapKinds(selected);
  if (framedMethodsWritten(selected.bindings, call, GETTER_SCOPE)) return 'getter';
  if (definite && kinds.some((kind) => framedReceiverInstalled(file, kind))) return 'getter';
  if (kinds.some((kind) => framedMutatorsInstalled(file, kind))) return 'contents';
  return framedMethodsWritten(selected.bindings, call, MUTATOR_SCOPE) ? 'contents' : undefined;
}

/**
 * Whether the Map's declared value type admits an Error, as one none is declared for does: its
 * construction's own argument, else the value argument of the annotation of the name it is read
 * through, past local aliases (`framedDeclaredAdmitted`).
 */
export function unseenAdmits(selected: MapReading): boolean {
  const written = selected.construction?.typeArguments;
  return framedDeclaredAdmitted({ written, annotation: selected.type }, 'Map', 1);
}

/**
 * A written construction given an input the compile cannot read (`framedUnreadInput`) may hold an
 * Error where its declared value type admits one (`unseenAdmits`).
 */
export function unreadEntries(selected: MapReading): boolean {
  const input = selected.construction?.arguments?.[0];
  return input !== undefined && framedUnreadInput(input, true) && unseenAdmits(selected);
}

/**
 * What the file may install as the get the prototype of each of the collection kinds holds
 * (`framedInstalledMethods`).
 */
export function installedGetters(
  call: CallExpression,
  kinds: readonly string[],
): readonly InstalledMethod[] {
  const file = call.getSourceFile();
  return kinds.flatMap((kind) => framedInstalledMethods(file, kind, 'get'));
}
