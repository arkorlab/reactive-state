import { type Expression, type Node, SyntaxKind } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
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

/**
 * Whether an answer leaves the receiver as it is. A name `undefined` that a parameter, a pattern,
 * a `catch`, an import or a declaration gives is no global: it holds whatever it was given.
 */
function keepsReceiver(value: Expression): boolean {
  return (
    value.kind === SyntaxKind.ThisKeyword ||
    value.kind === SyntaxKind.VoidExpression ||
    globalPathOf(value)?.join('.') === 'undefined'
  );
}
