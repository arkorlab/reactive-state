import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const EVENTS: ReadonlySet<string> = new Set(['Event']);
const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const REFLECTS: ReadonlySet<string> = new Set(['Reflect']);

/** A fixed two-argument reflected native construction retains a quiet bound Event target. */
export function boundReflectedEvent(
  node: CallExpression,
  seen: ReadonlySet<Expression>,
  observed: (value: Expression, observer: Expression) => boolean,
): boolean {
  const observer = seen.values().next().value;
  if (
    observer === undefined ||
    !observed(node, observer) ||
    !framedNativeConstructor(node.expression, CONSTRUCTS) ||
    node.arguments.length !== 2 ||
    !unchangedNativeBind(node.expression, node, REFLECTS)
  )
    return false;
  const [target, list] = node.arguments;
  if (target === undefined || list === undefined || !isArrayLiteralExpression(unwrapped(list)))
    return false;
  const source = framedQuietSource(target);
  if (source === undefined || !isCallExpression(source)) return false;
  const bound = boundCallOf({ expression: source });
  return (
    bound !== undefined &&
    framedNativeConstructor(bound.source, EVENTS) &&
    framedQuietInputs([...bound.binding.arguments, list], EVENTS) &&
    unchangedNativeBind(bound.source, bound.binding, EVENTS) &&
    unchangedNativeBind(bound.source, node, EVENTS) &&
    unchangedNativeBind(bound.source, observer, EVENTS)
  );
}
