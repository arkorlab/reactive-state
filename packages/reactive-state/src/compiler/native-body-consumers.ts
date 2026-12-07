import {
  type Expression,
  isGetAccessorDeclaration,
  isPropertyDeclaration,
  type Node,
} from 'typescript/ast';

import { framedSourceValues } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { nativeCallableSource } from './native-out-writes.ts';

export const BODY_CONSUMERS: ReadonlySet<string> = new Set([
  'arrayBuffer',
  'blob',
  'bytes',
  'formData',
  'json',
  'text',
]);
export const BODY_TYPES: ReadonlySet<string> = new Set(['Request', 'Response']);
export const BODY_CLONES: ReadonlySet<string> = new Set([
  'Request.prototype.clone',
  'Response.prototype.clone',
]);
const PROTOTYPE_PARTS = 3;

/** Only Request and Response prototype consumers establish a native borrowed body write. */
export function nativeBodyCall(source: Expression): boolean {
  return nativeBodyPath(nativeCallableSource(source).path);
}

/** A selected native clone returns a body owner whose readable stream follows the original body. */
export function nativeBodyClone(source: Expression): boolean {
  return BODY_CLONES.has(nativeCallableSource(source).path?.join('.') ?? '');
}

/** Only the existing native body consumer paths write a borrowed actual receiver. */
export function nativeBodyPath(path: readonly string[] | undefined): boolean {
  return (
    path?.length === PROTOTYPE_PARTS &&
    BODY_TYPES.has(path[0] ?? '') &&
    path[1] === 'prototype' &&
    BODY_CONSUMERS.has(path[2] ?? '')
  );
}

/** A data field or a synchronous getter can supply a native callable directly on the receiver. */
export function nativeMemberValue(member: Node, matches: (value: Expression) => boolean): boolean {
  const supplies = (value: Expression): boolean =>
    possibleResults(value).some((result) => matches(result));
  if (isPropertyDeclaration(member))
    return member.initializer !== undefined && supplies(member.initializer);
  return isGetAccessorDeclaration(member) && answersOf(member).some((answer) => supplies(answer));
}

/** What a conditional or logical expression may result in: each operand the code shows it may keep. */
function possibleResults(value: Expression): readonly Expression[] {
  const choices = framedSourceValues(value);
  return choices === undefined ? [value] : choices.flatMap((choice) => possibleResults(choice));
}
