import {
  type Expression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { ownConstant, readsOf } from './declared-names.ts';
import { standing } from './primitive-writes.ts';

/**
 * Whether the walk may not see each use of an object's literal, as the walks of what the language
 * lends a member of it by a name the code computes read it (`hook-lent.ts`, `lent-values.ts`): of a
 * literal a name holds that no `const` of its module gives it — a `let`'s, a pattern's, an export's —
 * or one handed on, written where it is or read of that `const`, to a call, returned, assigned,
 * where the code does not read a member of it and the caller does not read the site (`accounted`).
 */
export function escapes(
  literal: ObjectLiteralExpression,
  accounted: (site: Expression) => boolean,
): boolean {
  const holder = standing(literal).parent;
  if (!isVariableDeclaration(holder)) {
    return handedOn(literal, accounted);
  }
  if (!(ownConstant(holder) && isIdentifier(holder.name))) {
    return true;
  }
  return readsOf(holder).some((read) => handedOn(read, accounted));
}

/** Whether `site` is handed on (see above): neither what a member is read of nor `accounted`. */
function handedOn(site: Expression, accounted: (site: Expression) => boolean): boolean {
  const at = standing(site);
  const { parent } = at;
  return !(
    accounted(site) ||
    ((isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
      parent.expression === at)
  );
}
