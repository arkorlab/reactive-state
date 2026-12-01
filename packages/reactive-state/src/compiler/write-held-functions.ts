import type { Node, SourceFile } from 'typescript/ast';

import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import { functionNodes } from './cross-functions.ts';
import { isScript } from './typescript.ts';
import type { Keys } from './write-declarations.ts';

/** The source functions `keys` select of what `held` names of its module. */
export function heldFunctions(
  held: { readonly holder: string; readonly name: string },
  reading: { readonly parse: (file: string) => SourceFile },
  keys: Keys,
): readonly Node[] {
  if (!isScript(held.holder)) return [];
  const sourceFile = reading.parse(held.holder);
  const value = declaredName(sourceFile, held.name) ?? exportedValue(sourceFile, held.name);
  return value === undefined ? [] : functionNodes(value, keys);
}
