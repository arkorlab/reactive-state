import type { Node } from 'typescript/ast';

import { runsPerCall } from './kept-code.ts';
import { literalSpecifier } from './load-specifiers.ts';
import { callsRequire, isImport, requireSpecifier } from './write-module-loads.ts';

/** A request may evaluate an unknown module and its unknown initialization effects. */
export function loadsComputedAt(node: Node, lateInitialization = false): boolean {
  if (!(isImport(node) || callsRequire(node)) || (!lateInitialization && !runsPerCall(node)))
    return false;
  const specifier = isImport(node) ? node.arguments[0] : requireSpecifier(node);
  return literalSpecifier(specifier) === undefined;
}
