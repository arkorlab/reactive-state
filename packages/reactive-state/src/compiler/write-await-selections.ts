import {
  type Expression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  isTypeAssertion,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import type { Keys } from './write-declarations.ts';
import { callsRequire, effectiveLoadSpecifier, isImport } from './write-module-loads.ts';

/** `value` within what wraps it and changes nothing of it: parentheses, a cast — `<T>x` too — `!`. */
function bare(value: Expression): Expression {
  let at = unwrapped(value);
  while (isTypeAssertion(at)) {
    at = unwrapped(at.expression);
  }
  return at;
}

/** The specifier `load` names the module it loads by, written as it is: `x` of `import('x')`. */
function specifierOf(load: Node): string | undefined {
  if (!isCallExpression(load)) return undefined;
  const specifier = effectiveLoadSpecifier(load);
  return specifier !== undefined &&
    (isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier))
    ? specifier.text
    : undefined;
}

/**
 * The module whose namespace `value` is, where the code loads it by a specifier written as it is:
 * `x` of `await import('x')`, and of `require('x')` where `require` is CommonJS's — a global, which
 * no code of the module's declares (`callsRequire`).
 */
export function namespaceOf(value: Expression): string | undefined {
  const awaited = isAwaitExpression(value) ? bare(value.expression) : undefined;
  if (awaited !== undefined && isImport(awaited)) {
    return specifierOf(awaited);
  }
  const load = awaited ?? value;
  return callsRequire(load) ? specifierOf(load) : undefined;
}

/** What `value` answers, past what wraps it: an assignment what it assigns, a comma what comes last. */
export function answered(
  value: Expression,
  awaitedAt: readonly number[],
): { readonly of: Expression; readonly awaitedAt: readonly number[] } {
  let at = bare(value);
  const fulfilled = [...awaitedAt];
  while (isAwaitExpression(at) || isBinaryExpression(at)) {
    if (isAwaitExpression(at)) {
      if (namespaceOf(at) !== undefined) break;
      fulfilled.push(0);
      at = bare(at.expression);
    } else if (
      at.operatorToken.kind === SyntaxKind.EqualsToken ||
      at.operatorToken.kind === SyntaxKind.CommaToken
    ) {
      at = bare(at.right);
    } else break;
  }
  return { of: at, awaitedAt: fulfilled };
}

/**
 * What `value` reads its members off, past them and what each answers (`answered`), and the keys
 * they read, the first read first: `holders`, and `state` and `box`, of `holders.state.box`.
 */
export function membersOff(
  value: Expression,
  awaitedAt: readonly number[],
): { readonly of: Expression; readonly keys: Keys; readonly awaitedAt: readonly number[] } {
  const keys: (string | undefined)[] = [];
  let answer = answered(value, awaitedAt);
  let at = answer.of;
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    if (isPropertyAccessExpression(at)) keys.unshift(at.name.text);
    else {
      const index = bare(at.argumentExpression);
      keys.unshift(isNumericLiteral(index) ? String(Number(index.text)) : literalName(at));
    }
    answer = answered(
      at.expression,
      answer.awaitedAt.map((offset) => offset + 1),
    );
    at = answer.of;
  }
  return { keys, of: at, awaitedAt: answer.awaitedAt };
}
