import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isClassExpression,
  isIdentifier,
  isObjectLiteralExpression,
  type NewExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { type Answering, parametersOf } from './answers.ts';
import { globalPathOf } from './code-globals.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { declarationOf } from './framed.ts';
import { targetsOf } from './kept-code.ts';
import { middlewareCallbackHandoff } from './middleware-callback-handoffs.ts';
import { selectedValue } from './middleware-selections.ts';
import { bindingIdentifiers } from './scope.ts';
import { writtenBy } from './written.ts';

/** The existing middleware identity and parameter-write proofs a serialization uses. */
interface SerializationReading {
  readonly retains: (value: Expression) => boolean;
  readonly mutates: (name: Identifier, owner: Answering) => boolean;
  readonly functionOf: (expression: Expression) => Answering | undefined;
  readonly primitives: ReadonlySet<SyntaxKind>;
}

/** Native callback arguments retain their original identities through the existing write providers. */
export function callbackMutation(call: CallExpression, reading: SerializationReading): boolean {
  const given = middlewareCallbackHandoff(call, selectedValue);
  if (given === undefined || !reading.retains(given.receiver)) return false;
  if (given.unknown) return true;
  const expression = given.callback;
  if (expression === undefined) return false;
  const value = framedQuietSource(expression);
  if (value !== undefined && nonCallback(value, reading.primitives)) return false;
  const fn = reading.functionOf(expression);
  if (value === undefined || fn?.body === undefined || replacedReplacer(value) || replacerThis(fn))
    return true;
  return parametersOf(fn).some((parameter, index) => {
    const rest = parameter.dotDotDotToken !== undefined;
    const handed = rest ? given.slots.some((slot) => slot >= index) : given.slots.includes(index);
    if (!handed || (!rest && given.primitiveItems && index !== given.arraySlot)) return false;
    return bindingIdentifiers(parameter.name).some((name) => reading.mutates(name, fn));
  });
}

/** A source-known noncallable performs no callback invocation. */
function nonCallback(value: Expression, primitives: ReadonlySet<SyntaxKind>): boolean {
  return (
    primitives.has(value.kind) ||
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    isClassExpression(value) ||
    globalPathOf(value)?.join('.') === 'undefined'
  );
}

/** Only a source-proven readonly replacer keeps native serialization from escaping a collection. */
export function serializationMutation(
  call: CallExpression | NewExpression,
  reading: SerializationReading,
): boolean {
  const given = framedArgumentPrefix(call);
  const value = given.values[0];
  if (value === undefined || !reading.retains(value)) return false;
  return given.unknown || !readonlyReplacer(given.values[1], reading);
}

/** A literal noncallback is ignored or lists properties; a local callback must keep its inputs. */
function readonlyReplacer(
  expression: Expression | undefined,
  reading: SerializationReading,
): boolean {
  if (expression === undefined) return true;
  const value = framedQuietSource(expression);
  if (value === undefined) return false;
  if (
    reading.primitives.has(value.kind) ||
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return true;
  const fn = reading.functionOf(expression);
  if (fn?.body === undefined || replacerThis(fn)) return false;
  if (replacedReplacer(value)) return false;
  return parametersOf(fn).every((parameter) =>
    bindingIdentifiers(parameter.name).every((name) => !reading.mutates(name, fn)),
  );
}

/** A replaced lexical function binding adds no callable snapshot proof, even through a constant alias. */
function replacedReplacer(value: Expression): boolean {
  if (!isIdentifier(value)) return false;
  const declaration = declarationOf(value);
  const pending: Node[] = [value.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const written = writtenBy(node);
    if (
      written !== undefined &&
      targetsOf(written).some(
        (target) => isIdentifier(target) && declarationOf(target) === declaration,
      )
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** A native replacer's supplied receiver remains opaque rather than inventing a readonly proof. */
function replacerThis(fn: Answering): boolean {
  const pending: Node[] = [fn];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.kind === SyntaxKind.ThisKeyword) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}
