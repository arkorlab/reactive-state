import {
  type CallExpression,
  type Expression,
  isComputedPropertyName,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { literalKey } from './exported-values.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { writtenDescriptors } from './throw-definitions.ts';
import type { Keys } from './write-declarations.ts';

/** Native Reflect.set installs its raw value on the receiver, defaulting to the target. */
interface SetPublication {
  readonly value: Expression;
  readonly path: Keys;
  readonly whole?: true;
}
const SET = { receiver: 3, slots: 4 } as const;

/** Each possible receiver keeps the key and value positions without descriptor-value inference. */
export function reflectSetPublications(
  call: CallExpression,
  given: readonly Expression[],
  exportedPath: (value: Expression) => Keys | undefined,
): readonly SetPublication[] {
  const prefix = framedArgumentPrefix(call, given, SET.slots);
  const targets = nativeArgumentAt(call, given, 0);
  const explicit = nativeArgumentAt(call, given, SET.receiver);
  const receivers =
    !prefix.unknown && prefix.values.length > SET.receiver ? explicit : [...explicit, ...targets];
  const keys = nativeArgumentAt(call, given, 1);
  const values = nativeArgumentAt(call, given, 2);
  const whole = prefix.unknown ? { whole: true as const } : {};
  return receivers.flatMap((receiver) => {
    const path = exportedPath(receiver);
    if (path === undefined) return [];
    return keys.flatMap((selected) => {
      const key = literalKey(unwrapped(selected));
      const possible = targets.some((target) => !targetBlocksData(target, key));
      return possible ? values.map((value) => ({ value, path: [...path, key], ...whole })) : [];
    });
  });
}

/** Literal accessors block raw receiver installation; mutable native call results stay conservative. */
function targetBlocksData(target: Expression, key: string | undefined): boolean {
  if (key === undefined) return false;
  let value = unwrapped(target);
  const seen = new Set<Expression>();
  while (isObjectLiteralExpression(value) && !seen.has(value)) {
    seen.add(value);
    const known = writtenDescriptors(value, undefined);
    if (known === undefined) return false;
    const property = known.properties.get(key);
    if (property !== undefined) return property.kind === 'accessor' || !property.writable;
    const prototype = literalPrototype(value);
    if (prototype === undefined) return false;
    value = unwrapped(prototype);
  }
  return false;
}

/** A written prototype-setting field is distinct from computed and shorthand data entries. */
function literalPrototype(value: Expression): Expression | undefined {
  if (!isObjectLiteralExpression(value)) return undefined;
  for (const property of value.properties) {
    if (!isPropertyAssignment(property) || isComputedPropertyName(property.name)) continue;
    const key = isIdentifier(property.name) ? property.name.text : literalKey(property.name);
    if (key === '__proto__') return property.initializer;
  }
  return undefined;
}
