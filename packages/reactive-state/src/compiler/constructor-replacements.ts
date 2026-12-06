import { type Expression, isIdentifier, type Node, SyntaxKind } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { declarationOf } from './framed.ts';
import { answersOf } from './kept-code.ts';

/**
 * What a derived constructor answers that may replace the receiver `super()` returned: each answer
 * but `this`, `void 0` and the global `undefined`, which leave it in place as a bare `return` does.
 */
export function replacementsOf(constructor: Node): readonly Expression[] {
  return answersOf(constructor)
    .map((answer) => unwrapped(answer))
    .filter((value) => !keepsReceiver(value));
}

/** Whether an answer leaves the receiver as it is. */
function keepsReceiver(value: Expression): boolean {
  if (value.kind === SyntaxKind.ThisKeyword || value.kind === SyntaxKind.VoidExpression)
    return true;
  return isIdentifier(value) && value.text === 'undefined' && declarationOf(value) === undefined;
}
