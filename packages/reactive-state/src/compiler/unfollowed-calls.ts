import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';

/**
 * The calls whose answers the reading of what `JSON.stringify` serializes (`json-serialized.ts`)
 * does not follow, which may answer anything: of the language's functions that install members, or
 * make an object of members whose names they read of what they are handed (`installsUnread`), and of
 * a method of a `this` the walk finds no body of (`ofThis`).
 */

/**
 * The language's functions that install members on what they are handed, or make an object of
 * members whose names they read of what they are handed — `toJSON` among them — which the reading
 * does not follow.
 */
const INSTALLING: ReadonlySet<string> = new Set([
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.fromEntries',
  'Object.setPrototypeOf',
  'Reflect.defineProperty',
  'Reflect.setPrototypeOf',
]);

/**
 * Whether `call`, of a function of the language's, answers what the reading does not follow: of a
 * function that installs members (`INSTALLING`), and of `Object.create` given its descriptors, or a
 * spread.
 */
export function installsUnread(call: CallExpression): boolean {
  const global = globalPathOf(unwrapped(call.expression))?.join('.');
  if (global !== undefined && INSTALLING.has(global)) {
    return true;
  }
  const spread = call.arguments.some((each) => isSpreadElement(each));
  return global === 'Object.create' && (spread || call.arguments.length > 1);
}

/** Whether `callee` is a member of `this`, `this.make`. */
export function ofThis(callee: Expression): boolean {
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unwrapped(callee.expression).kind === SyntaxKind.ThisKeyword
  );
}
