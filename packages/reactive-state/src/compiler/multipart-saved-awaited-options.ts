import {
  type Expression,
  type Identifier,
  type Node,
  isCallExpression,
  isNewExpression,
  isSourceFile,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { useOf } from './code-globals.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { quietObjectKeysRead } from './multipart-assigned-options.ts';
import { awaitedRequestOptions } from './multipart-awaited.ts';
import { quietFormDataRead } from './multipart-constructor-history.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

const REQUESTS: ReadonlySet<string> = new Set(['Request']);
const OBJECTS: ReadonlySet<string> = new Set(['Object']);
const OBJECT_KEYS: ReadonlySet<string> = new Set(['Object.keys']);
const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);

/** A saved whole alias retains an awaited options source until an opaque use or replacement. */
export function savedAwaitedRequestOptions(given: Expression): Expression | undefined {
  const awaited = framedQuietSource(given, quietSavedOptionsRead) ?? given;
  if (awaited !== given && !unchangedRequestAtUse(given)) return undefined;
  return awaitedRequestOptions(awaited);
}

/** A discarded value or native Object.keys does not expose the proven plain options object. */
function quietSavedOptionsRead(name: Identifier): boolean {
  const { parent } = useOf(name);
  if (quietFormDataRead(name)) return true;
  if (!isCallExpression(parent) || parent.arguments.length !== 1) return false;
  return (
    framedNativeConstructor(parent.expression, OBJECT_KEYS) &&
    unchangedNativeBind(parent.expression, parent, OBJECTS, quietObjectKeysRead)
  );
}

/** Saved options cannot establish native serialization after a Request constructor replacement. */
function unchangedRequestAtUse(given: Expression): boolean {
  let current: Node = given.parent;
  while (!isCallExpression(current) && !isNewExpression(current)) {
    if (isSourceFile(current)) return false;
    current = current.parent;
  }
  const target = isCallExpression(current)
    ? nativePairArguments(current, CONSTRUCTS)?.[0]
    : current.expression;
  if (target === undefined) return false;
  const bound = boundCallOf({ expression: target });
  const original = bound?.source ?? target;
  if (!framedNativeConstructor(original, REQUESTS)) return false;
  if (bound !== undefined && !unchangedNativeBind(original, bound.binding, REQUESTS)) return false;
  return unchangedNativeBind(original, current, REQUESTS, quietFormDataRead);
}
