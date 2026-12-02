import { type Expression, isCallExpression, isNewExpression, type Node } from 'typescript/ast';

import { functionSources } from './cross-functions.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { convertedOrigin } from './native-object-inputs.ts';
import type { HeldImport } from './write-origins.ts';

/** An original imported constructor gates possible Object input origins until program lookup. */

type Scene = Map<Node, Set<string>> & {
  readonly copying?: Node;
  readonly returning?: true;
  readonly awaitedAt?: readonly number[];
};

/** Direct imported calls and constructions retain their original first-input nodes conditionally. */
export function importedObjectOrigins(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[],
): readonly HeldImport[] {
  if (!isCallExpression(value) && !isNewExpression(value)) return [];
  if (functionSources(value.expression).imports.length === 0) return [];
  const prefix = framedArgumentPrefix(value, value.arguments ?? [], 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return [];
  const input = prefix.values[0];
  if (input === undefined) return [];
  return held(input, path, scene).map((each) => {
    const origin = convertedOrigin(each, path);
    return {
      ...origin,
      objectConstructors: [...(origin.objectConstructors ?? []), value.expression],
    };
  });
}
