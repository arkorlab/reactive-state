import { isCallExpression, isIdentifier, type Node } from 'typescript/ast';

import { useOf } from './code-globals.ts';
import { runsPerCall } from './kept-code.ts';
import { readsGlobal } from './read-declarations.ts';

/**
 * Whether code calls the global `eval` directly, which runs code made of text in the scope around
 * the call: what a shell's root may write by it (`shell-shape.ts`), and what it may change of the
 * modules it imports (`cross-eval.ts`).
 */

/** Whether `node` reads global eval for a direct, request-time call with its lexical environment. */
export function callsDirectEval(node: Node, lateInitialization = false): boolean {
  if (!isIdentifier(node) || node.text !== 'eval' || !readsGlobal(node)) return false;
  const { at, parent } = useOf(node);
  return (
    isCallExpression(parent) &&
    parent.expression === at &&
    parent.questionDotToken === undefined &&
    (lateInitialization || runsPerCall(parent))
  );
}
