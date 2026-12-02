import { type SourceFile } from 'typescript/ast';

import {
  globalIndexMayReset,
  regExpDispatchOpaque,
  regExpReceiverDispatchOpaque,
} from './native-regexp-indices.ts';
import { type RegExpHolder, nativeRegExpSources } from './native-regexp-sources.ts';
import { globalPatternResets, keepsPatternIndex, symbolPatternChanges } from './pattern-writes.ts';

interface Reading {
  readonly parse: (file: string) => SourceFile;
}
const INDEXING_METHODS = new Set(['exec', 'test']);
const CHANGING_METHODS = new Set([...INDEXING_METHODS, 'Symbol.match', 'Symbol.replace']);
const PROTOCOLS = new Set(['Symbol.matchAll', 'Symbol.search', 'Symbol.split']);

/** Source-written imported native patterns retain every selected index advance or unproven zero reset. */
export function importedRegExpChanges(
  held: RegExpHolder,
  method: string,
  reading: Reading,
): boolean {
  const patterns = nativeRegExpSources(held, reading);
  if (patterns.length === 0) return false;
  const opaque = regExpDispatchOpaque(method, reading);
  if (!opaque && !CHANGING_METHODS.has(method) && !PROTOCOLS.has(method)) return false;
  return patterns.some((pattern) => {
    return (
      opaque ||
      regExpReceiverDispatchOpaque(pattern, reading) ||
      (INDEXING_METHODS.has(method) && keepsPatternIndex(pattern)) ||
      symbolPatternChanges(method, pattern) ||
      (globalPatternResets(method, pattern) && globalIndexMayReset(pattern, reading))
    );
  });
}
