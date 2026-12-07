import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { initializerOf } from './framed-declarations.ts';

/** A native bind result's source callable and original wrapper arguments. */
export interface BoundCall {
  readonly source: Expression;
  readonly binding: CallExpression;
}

/** A directly initialized or immediately invoked bind wrapper, never another call result. */
export function boundCallOf(call: Pick<CallExpression, 'expression'>): BoundCall | undefined {
  const callee = unwrapped(call.expression);
  const declared = isIdentifier(callee) ? initializerOf(callee) : callee;
  const binding = declared === undefined ? undefined : unwrapped(declared);
  if (binding === undefined || !isCallExpression(binding)) return undefined;
  const binder = unwrapped(binding.expression);
  if (!isPropertyAccessExpression(binder) && !isElementAccessExpression(binder)) return undefined;
  const name = isPropertyAccessExpression(binder) ? binder.name.text : literalName(binder);
  return name === 'bind' ? { source: binder.expression, binding } : undefined;
}
