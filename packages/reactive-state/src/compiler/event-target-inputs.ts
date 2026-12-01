import {
  type CallExpression,
  type Expression,
  isCallExpression,
  type NewExpression,
} from 'typescript/ast';

import { nativeObjectInput } from './native-object-inputs.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native target-returning methods keep possible original Event identity, not a quiet-member proof. */
const TARGET_METHODS: ReadonlySet<string> = new Set([
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
  'Object.setPrototypeOf',
]);

/** Reuse fixed native frames and their original first inputs without cloning or caller substitution. */
export function eventTargetInputs(node: CallExpression | NewExpression): readonly Expression[] {
  const converted = nativeObjectInput(node);
  if (converted !== undefined) return [converted];
  const target = isCallExpression(node)
    ? nativePrefixArguments(node, TARGET_METHODS, 1)?.[0]
    : undefined;
  return target === undefined ? [] : [target];
}
