import {
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { quietCollectionLiteralInput } from './native-collection-literal-input.ts';
import { reflectedRead } from './render-intl-reflections.ts';

const COLLECTIONS = new Set(['Map', 'Set']);
const REFLECT = new Set(['Reflect']);

/** A native Map or Set size getter returns a Number on an unchanged fresh instance. */
export function nativeCollectionSizeValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = collectionSizeSelection(value);
  if (selected === undefined) return false;
  const name = nativeCollection(selected.receiver, selected.point);
  if (name === undefined) return false;
  return (
    selected.explicitReceiver === undefined ||
    nativeCollection(selected.explicitReceiver, selected.point) === name
  );
}

/** Keep the original target, selected key, point and optional reflected receiver. */
function collectionSizeSelection(value: Expression):
  | {
      readonly receiver: Expression;
      readonly point: Expression;
      readonly explicitReceiver?: Expression;
    }
  | undefined {
  const target = unwrapped(value);
  if (isPropertyAccessExpression(target) || isElementAccessExpression(target))
    return frameMemberName(target) === 'size'
      ? { receiver: target.expression, point: target }
      : undefined;
  if (!isCallExpression(target)) return undefined;
  const read = reflectedRead(target);
  if (read?.key === undefined || !unchangedNativeBind(target.expression, target, REFLECT))
    return undefined;
  const keys = framedKeyNames(read.key);
  if (keys?.includes('size') !== true) return undefined;
  return {
    receiver: read.target,
    point: target,
    ...(read.receiver !== undefined && { explicitReceiver: read.receiver }),
  };
}

/** Whole unexposed aliases keep a no-argument native constructor and its accessor identity. */
function nativeCollection(receiver: Expression, point: Expression): string | undefined {
  return selectedCollection(receiver, point);
}

/** Only has-result readers opt into quiet source-written literal initializers. */
export function nativeCollectionForHas(
  receiver: Expression,
  point: Expression,
  quietRead?: (name: Identifier) => boolean,
): string | undefined {
  return selectedCollection(receiver, point, true, quietRead);
}

function selectedCollection(
  receiver: Expression,
  point: Expression,
  allowLiteral = false,
  quietRead?: (name: Identifier) => boolean,
): string | undefined {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined || !isNewExpression(source)) return undefined;
  if (!unchangedNativeBind(source.expression, point, COLLECTIONS, quietRead)) return undefined;
  for (const name of COLLECTIONS) {
    if (!framedNativeConstructor(source.expression, new Set([name]))) continue;
    if ((source.arguments?.length ?? 0) === 0) return name;
    return allowLiteral && quietCollectionLiteralInput(source, point, name) ? name : undefined;
  }
  return undefined;
}
