import type { Node } from 'typescript/ast';

import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import type { ProgramReading } from './decoder-streams.ts';
import { receiverSources } from './receiver-sources.ts';
import { isScript } from './typescript.ts';

interface HeldBody {
  readonly holder: string;
  readonly name: string;
  readonly path: readonly string[];
}

/** Positive source receivers retained by resolved imported body owners; unknown roots stay opaque. */
export function importedCloneSources(
  held: readonly HeldBody[],
  reading: ProgramReading,
): readonly Node[] {
  return held.flatMap((each) => {
    if (each.name === '*' || !isScript(each.holder)) return [];
    const source = reading.parse(each.holder);
    const value = declaredName(source, each.name) ?? exportedValue(source, each.name);
    return value === undefined ? [] : receiverSources(value, each.path);
  });
}
