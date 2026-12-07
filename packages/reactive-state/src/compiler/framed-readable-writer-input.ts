import {
  type Expression,
  type ObjectLiteralExpression,
  isArrayLiteralExpression,
  isCallExpression,
  isShorthandPropertyAssignment,
  isComputedPropertyName,
  isObjectLiteralExpression,
  isIdentifier,
  isPropertyAssignment,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import {
  framedQuietInputs,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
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
    if (
      isShorthandPropertyAssignment(property) &&
      isIdentifier(property.name) &&
      property.objectAssignmentInitializer === undefined
    ) {
      fields.push(property.name);
      continue;
    }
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
    nonThenable(value.arguments[0]) &&
    framedQuietInputs(value.arguments, PROMISE) &&
    unchangedNativeBind(value.expression, value, PROMISE)
  );
}

/** Promise resolution reads then on its input and invokes it when callable. */
function nonThenable(input: Expression | undefined): boolean {
  if (input === undefined) return false;
  if (framedQuietPrimitive(input)) return true;
  const source = framedQuietSource(input);
  if (source === undefined) return false;
  if (isArrayLiteralExpression(source)) return true;
  return (
    isObjectLiteralExpression(source) &&
    source.properties.every((field) => {
      if (!isPropertyAssignment(field) && !isShorthandPropertyAssignment(field)) return false;
      const name = writtenArrayKey(field.name);
      return name !== undefined && name !== '__proto__' && name !== 'then';
    })
  );
}
