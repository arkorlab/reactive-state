import {
  type Expression,
  type ObjectLiteralExpression,
  isCallExpression,
  isComputedPropertyName,
  isObjectLiteralExpression,
  isPropertyAssignment,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const LIMIT = 2048;
const PROMISE = new Set(['Promise']);
const RESOLVE = new Set(['Promise.resolve']);

/** A writer may follow a quiet native Promise in a finite written data object. */
export function framedReadableWriterInput(
  expression: Expression,
  quiet: (value: Expression) => boolean,
): boolean {
  const pending = [expression];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    if (seen.size >= LIMIT) return false;
    seen.add(value);
    if (quiet(value) || quietResolve(value)) continue;
    if (!isObjectLiteralExpression(value)) return false;
    const fields = writtenFields(value);
    if (fields === undefined) return false;
    pending.push(...fields);
  }
  return true;
}

/** Only data fields with static non-prototype names add original values. */
function writtenFields(value: ObjectLiteralExpression): readonly Expression[] | undefined {
  const fields: Expression[] = [];
  for (const property of value.properties) {
    if (!isPropertyAssignment(property) || isComputedPropertyName(property.name)) return undefined;
    const name = writtenArrayKey(property.name);
    if (name === undefined || name === '__proto__') return undefined;
    fields.push(property.initializer);
  }
  return fields;
}

/** Only original quiet inputs and an unchanged native Promise.resolve create this wrapper. */
function quietResolve(value: Expression): boolean {
  return (
    isCallExpression(value) &&
    framedNativeConstructor(value.expression, RESOLVE) &&
    value.arguments.length === 1 &&
    framedQuietInputs(value.arguments, PROMISE) &&
    unchangedNativeBind(value.expression, value, PROMISE)
  );
}
