import {
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { browserOnlyIn } from './browser-only.ts';
import type { WriteReading } from './cross-write-types.ts';
import { staticImportsOf } from './imported-modules.ts';
import { runsPerCall } from './kept-code.ts';
import { callsRequire, effectiveLoadSpecifier, isImport } from './write-module-loads.ts';

/** Original literal module loads made in a requested execution phase. */
function literalLoads(source: SourceFile, atRequest: boolean): readonly string[] {
  const found: string[] = [];
  const skips = browserOnlyIn(source);
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (skips(node)) continue;
    if ((isImport(node) || callsRequire(node)) && runsPerCall(node) === atRequest) {
      const specifier = effectiveLoadSpecifier(node);
      if (
        specifier !== undefined &&
        (isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier))
      ) {
        found.push(specifier.text);
      }
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** Reached application modules whose initialization can occur during a request. */
export function requestInitializedFiles(
  files: readonly string[],
  reading: WriteReading,
): ReadonlySet<string> {
  const available = new Set(files);
  const late = new Set<string>();
  const pending: string[] = [];
  const add = (specifier: string, from: string): void => {
    const target = reading.targetOf(specifier, from);
    if (target !== undefined && available.has(target) && !late.has(target)) {
      late.add(target);
      pending.push(target);
    }
  };
  for (const file of files) {
    const requested = literalLoads(reading.parse(file), true);
    for (const specifier of requested) add(specifier, file);
  }
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    const source = reading.parse(file);
    const staticImports = staticImportsOf(source);
    const startupLoads = literalLoads(source, false);
    for (const { specifier } of staticImports) add(specifier, file);
    for (const specifier of startupLoads) add(specifier, file);
  }
  return late;
}
