import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { fixedDateInput } from './dated.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { constantValue } from './numbers.ts';

const DATE = new Set([
  'Date',
  'Date.prototype.getTime',
  'Date.prototype.getUTCDate',
  'Date.prototype.getUTCDay',
  'Date.prototype.getUTCFullYear',
  'Date.prototype.getUTCHours',
  'Date.prototype.getUTCMilliseconds',
  'Date.prototype.getUTCMinutes',
  'Date.prototype.getUTCMonth',
  'Date.prototype.getUTCSeconds',
  'Date.prototype.valueOf',
]);
const METHODS = new Set([
  'getTime',
  'getUTCDate',
  'getUTCDay',
  'getUTCFullYear',
  'getUTCHours',
  'getUTCMilliseconds',
  'getUTCMinutes',
  'getUTCMonth',
  'getUTCSeconds',
  'valueOf',
]);
const DATE_STRINGS = new Set([
  'Date',
  'Date.prototype.toGMTString',
  'Date.prototype.toISOString',
  'Date.prototype.toUTCString',
]);
const STRING_METHODS = new Set(['toGMTString', 'toISOString', 'toUTCString']);
const DATE_JSON = new Set([
  'Date',
  'Date.prototype.Symbol.toPrimitive',
  'Date.prototype.toISOString',
  'Date.prototype.toJSON',
  'Date.prototype.valueOf',
]);
const MAX_DATE_MILLISECONDS = 8.64e15;
const JSON_METHOD = new Set(['toJSON']);
const REFLECT = new Set(['Reflect']);

/** A fixed source-known native Date method returns a Number when it completes. */
export function nativeDateNumberResult(call: CallExpression): boolean {
  return nativeDateResult(call, METHODS, DATE);
}

/** A fixed source-known native Date UTC text method returns a String when it completes. */
export function nativeDateStringResult(call: CallExpression): boolean {
  return nativeDateResult(call, STRING_METHODS, DATE_STRINGS);
}

/** An unexposed valid native Date's standard JSON conversion returns an ISO string. */
export function nativeDateJsonResult(call: CallExpression): boolean {
  const frame = dateResultFrame(call, JSON_METHOD);
  if (frame === undefined || !framedQuietInputs(frame.given, DATE_JSON)) return false;
  const source = framedQuietSource(frame.receiver, undefined, call.end);
  if (source === undefined || !isNewExpression(source)) return false;
  if (!framedNativeConstructor(source.expression, DATE_JSON)) return false;
  const args = source.arguments ?? [];
  const first = args[0];
  if (first === undefined || args.length !== 1 || !fixedDateInput(first)) return false;
  const value = constantValue(first, initializerOf);
  const valid =
    typeof value === 'number'
      ? Number.isFinite(value) && Math.abs(value) <= MAX_DATE_MILLISECONDS
      : typeof value === 'string' && Number.isFinite(Date.parse(value));
  return (
    valid && framedQuietInputs(args, DATE_JSON) && unchangedMethod(call, frame.borrowed, DATE_JSON)
  );
}

/** Both result kinds reuse the original Date receiver and native method proof. */
function nativeDateResult(
  call: CallExpression,
  methods: ReadonlySet<string>,
  owners: ReadonlySet<string>,
): boolean {
  const frame = dateResultFrame(call, methods);
  if (frame === undefined) return false;
  const source = framedQuietSource(frame.receiver, undefined, call.end);
  if (source === undefined) return false;
  if (!isNewExpression(source) || !framedNativeConstructor(source.expression, owners)) return false;
  const args = source.arguments ?? [];
  const first = args[0];
  if (first === undefined || args.length !== 1 || !fixedDateInput(first)) return false;
  if (!framedQuietInputs(args, owners)) return false;
  return unchangedMethod(call, frame.borrowed, owners);
}

/** Source-written receiver and native call frame retain the original argument nodes. */
function dateResultFrame(
  call: CallExpression,
  methods: ReadonlySet<string>,
):
  | {
      readonly name: string;
      readonly receiver: Expression;
      readonly given: readonly Expression[];
      readonly borrowed: boolean;
    }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'Date.prototype') {
    const name = borrowed.path.at(-1);
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return given !== undefined && name !== undefined && methods.has(name)
      ? { name, receiver: borrowed.receiver, given, borrowed: true }
      : undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  return name !== undefined && methods.has(name)
    ? { name, receiver: callee.expression, given: call.arguments, borrowed: false }
    : undefined;
}

/** A reflected frame separately proves its original native target and Reflect owner. */
function unchangedMethod(
  call: CallExpression,
  borrowed: boolean,
  owners: ReadonlySet<string>,
): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, owners);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, owners) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, owners)
  );
}
