import { type CallExpression, type Expression, isCallExpression } from 'typescript/ast';

import { framedPropertyNames } from './framed-symbol-keys.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Original descriptor data values add positive native method candidates without a history proof. */
interface DescriptorValueSource {
  readonly value: Expression;
  readonly keys: readonly string[];
}
const DESCRIPTORS: ReadonlySet<string> = new Set([
  'Object.getOwnPropertyDescriptor',
  'Reflect.getOwnPropertyDescriptor',
]);

const DESCRIPTOR_MAPS: ReadonlySet<string> = new Set(['Object.getOwnPropertyDescriptors']);

/** Only the known native URL pathname setter supplements data-value method selections. */
function descriptorSource(
  target: Expression,
  name: string,
  field: 'value' | 'set',
  rest: readonly string[],
): DescriptorValueSource | undefined {
  if (
    field === 'set' &&
    (name !== 'pathname' || nativeCallableSource(target).path?.join('.') !== 'URL.prototype')
  )
    return undefined;
  return { value: target, keys: [name, ...rest] };
}

/** A native descriptor map consumes its selected member entry and descriptor field once. */
function pluralDescriptorValueSource(
  value: CallExpression,
  keys: readonly string[],
): DescriptorValueSource | undefined {
  const name = keys[0];
  const field = keys[1];
  if (name === undefined || (field !== 'value' && field !== 'set')) return undefined;
  const target = nativePrefixArguments(value, DESCRIPTOR_MAPS, 1)?.[0];
  return target === undefined ? undefined : descriptorSource(target, name, field, keys.slice(2));
}

/** A selected value keeps its original target node and one source-known property key. */
export function nativeDescriptorValueSource(
  value: Expression,
  keys: readonly string[],
): DescriptorValueSource | undefined {
  if (!isCallExpression(value)) return undefined;
  const plural = pluralDescriptorValueSource(value, keys);
  if (plural !== undefined) return plural;
  const field = keys[0];
  if (field !== 'value' && field !== 'set') return undefined;
  const given = nativePairArguments(value, DESCRIPTORS);
  const target = given?.[0];
  const key = given?.[1];
  if (target === undefined || key === undefined) return undefined;
  const names = framedPropertyNames(key);
  const name = names?.length === 1 ? names[0] : undefined;
  return name === undefined ? undefined : descriptorSource(target, name, field, keys.slice(1));
}
