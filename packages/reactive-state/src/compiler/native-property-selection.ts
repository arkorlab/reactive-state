import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-key-names.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { reflectedRead } from './render-intl-reflections.ts';

const REFLECT = new Set(['Reflect']);

interface PropertyRead {
  readonly receiver: Expression;
  readonly point: Expression;
  readonly keys: readonly string[];
  readonly explicitReceiver?: Expression;
}

/** Each possible key must select a supported native member at the original read. */
export function nativePropertySelection(
  source: Expression,
  fields: Pick<ReadonlySet<string>, 'has'>,
): PropertyRead | undefined {
  const point = unwrapped(source);
  if (isPropertyAccessExpression(point)) {
    const name = frameMemberName(point);
    return name !== undefined && fields.has(name)
      ? { receiver: point.expression, keys: [name], point }
      : undefined;
  }
  if (isElementAccessExpression(point)) {
    const keys = framedKeyNames(point.argumentExpression);
    return supported(keys, fields) ? { receiver: point.expression, keys, point } : undefined;
  }
  if (!isCallExpression(point)) return undefined;
  const read = reflectedRead(point);
  if (read?.key === undefined || !unchangedNativeBind(point.expression, point, REFLECT))
    return undefined;
  const keys = framedKeyNames(read.key);
  if (!supported(keys, fields)) return undefined;
  return {
    receiver: read.target,
    keys,
    point,
    ...(read.receiver !== undefined && { explicitReceiver: read.receiver }),
  };
}

function supported(
  keys: readonly string[] | undefined,
  fields: Pick<ReadonlySet<string>, 'has'>,
): keys is readonly string[] {
  return keys !== undefined && keys.length > 0 && keys.every((name) => fields.has(name));
}
