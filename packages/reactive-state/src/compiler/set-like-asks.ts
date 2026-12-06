import {
  type Expression,
  isArrowFunction,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  type Node,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { possibleValues } from './class-candidates.ts';
import { globalPathOf } from './code-globals.ts';
import { returnsOf } from './getter-answers.ts';
import { cutWalk } from './returned-answers.ts';
import { memberName } from './write-member-names.ts';

/**
 * The functions a set's method that asks a set-like it is handed (`SET_ASKING`) calls as its
 * `has`, handing each an element of the set it is called of, as the walk of what a call hands a
 * function reads them (`handed-invocations.ts`): of a literal the module gives the set-like, a
 * function its `has` names or a call answers, `{ has: check }`, `{ has }`, `{ has: make() }`, or
 * a getter of it answers by a name. A function written there — a method, or one the member or the
 * getter holds as written — is what `lent-values.ts` lends. Of a set-like the module shows no
 * literal of, but a set or a map the language makes, the walk is cut.
 */

/** The language's classes whose instances are set-likes of no code of the application's. */
const NATIVE_SET_LIKES: ReadonlySet<string> = new Set(['Map', 'Set']);

/** Whether `node` is a function written where it stands, which `lent-values.ts` lends. */
export function isWritten(node: Node): boolean {
  const at = unwrapped(node as Expression);
  return isArrowFunction(at) || isFunctionExpression(at);
}

/**
 * What the members of `literal` that may be named `has` — so named, or by a name the code does not
 * spell — hold as its `has`, but a function written there: a name, a call, what a getter answers;
 * of a spread, which may hold one, a walk cut.
 */
function hasOfLiteral(literal: ObjectLiteralExpression): readonly Expression[] {
  return literal.properties.flatMap((property): readonly Expression[] => {
    if (isSpreadAssignment(property)) {
      cutWalk();
      return [];
    }
    const named = memberName(property.name);
    if (named !== undefined && named !== 'has') {
      return [];
    }
    if (isShorthandPropertyAssignment(property)) {
      return isIdentifier(property.name) ? [property.name] : [];
    }
    if (isPropertyAssignment(property)) {
      return isWritten(property.initializer) ? [] : [property.initializer];
    }
    return isGetAccessorDeclaration(property)
      ? returnsOf(property).filter((each) => !isWritten(each))
      : [];
  });
}

/**
 * Whether a set's method may call a `has` of the set-like `like` the walk does not read (see above):
 * of a literal that spreads what may hold one, or of a set-like it shows no literal of, but a set or
 * a map the language makes.
 */
export function setLikeUnread(like: Expression): boolean {
  return possibleValues(unwrapped(like)).some((value) => {
    if (isObjectLiteralExpression(value)) {
      return value.properties.some((property) => isSpreadAssignment(property));
    }
    const made = isNewExpression(value) ? globalPathOf(unwrapped(value.expression)) : undefined;
    return !NATIVE_SET_LIKES.has(made?.join('.') ?? '');
  });
}

/** The functions a set's method calls as the `has` of the set-like `like` it is handed (see above). */
export function setLikeHasOf(like: Expression): readonly Expression[] {
  return possibleValues(unwrapped(like)).flatMap((value): readonly Expression[] => {
    if (isObjectLiteralExpression(value)) {
      return hasOfLiteral(value);
    }
    const made = isNewExpression(value) ? globalPathOf(unwrapped(value.expression)) : undefined;
    if (!NATIVE_SET_LIKES.has(made?.join('.') ?? '')) {
      cutWalk();
    }
    return [];
  });
}
