import {
  type Expression,
  isComputedPropertyName,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isStringLiteral,
  type Node,
  type PropertyName,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { globalPathOf } from './code-globals.ts';

/**
 * Which of the language's well-known symbols a member's computed name is, as the walks of what holds
 * a value read it (`iterated-members.ts`, `hook-lent.ts`): `iterator` of `[Symbol.iterator]`, through
 * a name the module gives the symbol too, `const iterator = Symbol.iterator; { *[iterator]() { … } }`
 * (`candidatesOf`); `UNREAD` of a name the code does not show what it is, one a pattern gives among
 * them; none of a name the code spells as text or a number, nor of one that is not computed.
 */

/** Whether `node` is text or a number as the code writes it: a key, never a symbol. */
function spelled(node: Node): boolean {
  return isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node) || isNumericLiteral(node);
}

/** A computed name the code does not show what it is: any symbol it may be. */
export const UNREAD = 'unread';

/**
 * Which well-known symbol `name` is (see above): of each it may be, the one symbol; `UNREAD` where it
 * may be more than one, `cond ? Symbol.iterator : Symbol.toStringTag`, or one the code does not show.
 */
export function wellKnownOf(name: PropertyName): string | undefined {
  if (!isComputedPropertyName(name)) {
    return undefined;
  }
  const symbols = new Set<string>();
  const { unresolved, values } = candidatesOf(name.expression);
  let unread = unresolved;
  for (const value of values) {
    const at = unwrapped(value as Expression);
    // `Symbol.iterator` of the language's `Symbol`, never of a name the module gives it again.
    const [root, member, ...rest] = globalPathOf(at) ?? [];
    if (root === 'Symbol' && member !== undefined && rest.length === 0) {
      symbols.add(member);
    } else if (!spelled(at)) {
      unread = true;
    }
  }
  if (unread || symbols.size > 1) {
    return UNREAD;
  }
  const [only] = symbols;
  return only;
}
