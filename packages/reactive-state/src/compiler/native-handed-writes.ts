import type { Node } from 'typescript/ast';

import {
  importedNativePath,
  importedNativeWrites,
  type Reading,
} from './cross-native-callables.ts';
import { assignedNativeCallerArguments } from './native-assigned-callers.ts';
import { importedNativePipeWrites } from './native-pipe-writes.ts';

/**
 * What `node` writes of what it hands a function of the language's beside ordinary source, as
 * `nativeChanges` reads it: imported native arguments, pipe destinations and the arguments of an own
 * copied caller — the nodes they write, for a walk of what a function writes of what it is handed.
 */
export function nativeWritesOf(node: Node, reading: Reading): readonly Node[] {
  return [
    ...importedNativeWrites(node, reading),
    ...importedNativePipeWrites(node, (source) => importedNativePath(source, reading)),
    ...assignedNativeCallerArguments(node),
  ];
}
