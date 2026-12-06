import {
  type Expression,
  isClassDeclaration,
  isClassExpression,
  isGetAccessorDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  type Node,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { possibleValues } from './class-candidates.ts';
import { globalPathOf } from './code-globals.ts';
import { returnsOf } from './getter-answers.ts';
import { isWritten } from './set-like-asks.ts';
import { UNREAD, wellKnownOf } from './well-known-names.ts';

/**
 * The functions a method of text calls as the hook of what it is handed first (`HOOKED`), handing
 * each the text and what it is handed second, as the walk of what a call hands a function reads them
 * (`handed-invocations.ts`): of a literal the module gives what it is handed, a function its member
 * of the hook's symbol — or of a computed name the code does not show — names or a call answers,
 * `{ [Symbol.replace]: hook }`, or a getter of it answers by a name. A function written there is what
 * `hook-lent.ts` lends. A literal that spreads what may hold one, and what a class of the code's own
 * makes, or the class, have hooks the walk does not read (`hooksUnread`).
 */

/** The hook each method of text calls of what it is handed first, by its symbol's name. */
export const HOOKED: ReadonlyMap<string, string> = new Map([
  ['match', 'match'],
  ['matchAll', 'matchAll'],
  ['replace', 'replace'],
  ['replaceAll', 'replace'],
  ['search', 'search'],
  ['split', 'split'],
]);

/**
 * What the members of `literal` that may be the hook of `symbol` — so named, or by a computed name
 * the code does not show — hold as it, but a function written there: a name, a call, what a getter
 * answers.
 */
function hooksOfLiteral(literal: ObjectLiteralExpression, symbol: string): readonly Expression[] {
  return literal.properties.flatMap((property): readonly Expression[] => {
    if (isSpreadAssignment(property)) {
      return [];
    }
    const named = wellKnownOf(property.name);
    if (!(named === UNREAD || named === symbol)) {
      return [];
    }
    if (isPropertyAssignment(property)) {
      return isWritten(property.initializer) ? [] : [property.initializer];
    }
    return isGetAccessorDeclaration(property)
      ? returnsOf(property).filter((each) => !isWritten(each))
      : [];
  });
}

/** Whether `value` is a class of the code's own, or what one makes. */
function ofOwnClass(value: Node): boolean {
  if (isClassDeclaration(value) || isClassExpression(value)) {
    return true;
  }
  return isNewExpression(value) && globalPathOf(unwrapped(value.expression)) === undefined;
}

/**
 * What a method of text (`method`, called of its receiver and handed `given`) hands the hook of what
 * it is handed first, where the code names it rather than writes it there (see above), as the walk
 * of what a call hands a function reads it (`Invoked`): the text it is called of, at the first, and
 * what it is handed second, at the second, each as it is; none of another method.
 */
export function hookedBy(
  method: { readonly name: string; readonly receiver: Expression } | undefined,
  given: readonly Expression[],
): readonly {
  readonly callee: Expression;
  readonly handed: readonly {
    readonly at: number;
    readonly loose: boolean;
    readonly value: Expression;
  }[];
}[] {
  const symbol = method === undefined ? undefined : HOOKED.get(method.name);
  const [pattern, second] = given;
  if (method === undefined || symbol === undefined || pattern === undefined) {
    return [];
  }
  const handed = [
    { at: 0, loose: false, value: method.receiver },
    ...(second === undefined ? [] : [{ at: 1, loose: false, value: second }]),
  ];
  return possibleValues(unwrapped(pattern))
    .flatMap((value) => (isObjectLiteralExpression(value) ? hooksOfLiteral(value, symbol) : []))
    .map((callee) => ({ callee, handed }));
}

/**
 * Whether the method of text `method` may call a hook of `pattern` the walk does not read (see
 * above): of a literal that spreads what may hold one, or of a class of the code's own or what one
 * makes.
 */
export function hooksUnread(method: string, pattern: Expression): boolean {
  return (
    HOOKED.has(method) &&
    possibleValues(unwrapped(pattern)).some((value) => {
      return isObjectLiteralExpression(value)
        ? value.properties.some((property) => isSpreadAssignment(property))
        : ofOwnClass(value);
    })
  );
}
