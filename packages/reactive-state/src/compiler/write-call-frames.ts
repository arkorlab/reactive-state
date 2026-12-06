import type { Expression, Node } from 'typescript/ast';

import type { HeldImport } from './write-import-origins.ts';
import type { ReturnCall } from './write-return-arguments.ts';

/**
 * A call the reader of a returned value follows into the function it calls: while it reads what
 * that function answers, a formal of the function stands for what the call hands it — through any
 * name, relay or native the reader follows the answer by (`write-call-returns.ts`). The calls it
 * followed into before, `outer`, are the ones the call's own arguments are read by.
 */
export interface CallFrame {
  readonly fn: Node;
  readonly call: ReturnCall;
  /** How the reader follows what the call hands, where the call is written. */
  readonly held: (
    value: Expression,
    path: readonly string[],
    scene: Map<Node, Set<string>> & { readonly frames?: CallFrame },
  ) => readonly HeldImport[];
  readonly outer?: CallFrame;
}

/** The innermost of `frames` that followed a call into `fn`, where one did. */
export function frameInto(frames: CallFrame | undefined, fn: Node): CallFrame | undefined {
  for (let each = frames; each !== undefined; each = each.outer) if (each.fn === fn) return each;
  return undefined;
}

/** What tells the calls `frames` followed into apart: each call's module and place. */
export function framesKey(frames: CallFrame | undefined): readonly (readonly [string, number])[] {
  const key: (readonly [string, number])[] = [];
  for (let each = frames; each !== undefined; each = each.outer)
    key.push([each.call.call.getSourceFile().fileName, each.call.call.end]);
  return key;
}
