import type { CallExpression, Expression } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { literalKey } from './exported-values.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { writtenDescriptors } from './throw-definitions.ts';
import { prototypeOf } from './throw-writes.ts';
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
      if (receiverBlocksData(receiver, key)) return [];
      const possible = targets.some((target) => !targetBlocksData(target, key));
      return possible ? values.map((value) => ({ value, path: [...path, key], ...whole })) : [];
    });
  });
}

/** A known inherited or own accessor does not install raw data on the receiver. */
function targetBlocksData(target: Expression, key: string | undefined): boolean {
  if (key === undefined) return false;
  const seen = new Set<Expression>();
  for (
    let value: Expression | undefined = target;
    value !== undefined && !seen.has(value);
    value = prototypeOf(value, undefined)
  ) {
    seen.add(value);
    const known = writtenDescriptors(value, undefined);
    if (known === undefined) return false;
    const property = known.properties.get(key);
    if (property !== undefined) return property.kind === 'accessor' || !property.writable;
  }
  return false;
}

/** The receiver must be able to define or update its own selected property. */
function receiverBlocksData(receiver: Expression, key: string | undefined): boolean {
  if (key === undefined) return false;
  const known = writtenDescriptors(receiver, undefined);
  if (known === undefined) return false;
  const own = known.properties.get(key);
  return own === undefined ? !known.extensible : own.kind === 'accessor' || !own.writable;
}
