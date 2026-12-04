import {
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isTypeAssertion,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';

export interface RegexpSelection {
  readonly value: Expression;
  readonly keys: readonly (string | undefined)[];
}

/** Original member paths stop at an await so fulfillment applies before the selected field. */
export function regexpMemberSelection(expression: Expression): RegexpSelection {
  let value = unwrapped(expression);
  const keys: (string | undefined)[] = [];
  for (;;) {
    if (isTypeAssertion(value)) {
      value = unwrapped(value.expression);
      continue;
    }
    if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) break;
    keys.unshift(frameMemberName(value));
    value = unwrapped(value.expression);
  }
  return { value, keys };
}
