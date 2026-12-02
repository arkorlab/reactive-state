import { type Expression, isAwaitExpression, isObjectLiteralExpression } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { possibleWrappedAssign } from './multipart-assign-wrapper.ts';
import { possibleAwaitedMemberFormData } from './multipart-awaited-member.ts';
import { possibleAwaitedValue, possiblePromiseValue } from './multipart-awaited.ts';

/** A source-known awaited options value keeps possible original body candidates. */
export function possibleAwaitedOptions(
  given: Expression,
  possible: (value: Expression, body?: boolean) => boolean,
): boolean {
  if (
    possibleWrappedAssign(
      given,
      (value) =>
        possibleAwaitedMemberFormData(value, possible) || awaitedOptionsValue(value, possible),
      (value) => possible(value, true),
    )
  )
    return true;
  if (possibleAwaitedMemberFormData(given, possible)) return true;
  // Options written as an object literal are read where they are given, never awaited: their
  // spreads and `then` are no thenable inputs. The selections below read the spreads in order.
  if (!isObjectLiteralExpression(unwrapped(given)) && awaitedOptionsValue(given, possible))
    return true;
  return framedSelectedValues(given, ['body'], given).some((selected) => {
    return (
      selected.keys.length > 0 &&
      (possibleAwaitedMemberFormData(selected.value, possible) ||
        awaitedOptionsValue(selected.value, possible))
    );
  });
}

/** An await reachable through a written source may supply original options. */
function awaitedOptionsValue(given: Expression, possible: (value: Expression) => boolean): boolean {
  return possiblePromiseValue(given, (value) => {
    const source = unwrapped(value);
    return isAwaitExpression(source) && possibleAwaitedValue(source, (answer) => possible(answer));
  });
}
