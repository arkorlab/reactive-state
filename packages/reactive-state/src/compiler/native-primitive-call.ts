import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isClassExpression,
  isFunctionExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { WELL_KNOWN_SYMBOLS } from './framed-symbol-keys.ts';
import { nativeArrayIncludesResult } from './native-array-includes-result.ts';
import { nativeArrayIndexResult } from './native-array-index-result.ts';
import { nativeArrayJoinResult } from './native-array-join-result.ts';
import { nativeArrayMutationNumberResult } from './native-array-mutation-number-result.ts';
import { nativeArrayPredicateResult } from './native-array-predicate-result.ts';
import { nativeBooleanTextResult } from './native-boolean-text-result.ts';
import { nativeCollectionHasResult } from './native-collection-has-result.ts';
import { nativeDataViewPrimitiveHolders } from './native-dataview-result.ts';
import {
  nativeDateJsonResult,
  nativeDateNumberResult,
  nativeDateStringResult,
} from './native-date-number-result.ts';
import { nativeJsonParsedPrimitiveHolders } from './native-json-parsed-array.ts';
import { nativeNumberTextResult } from './native-number-text-result.ts';
import { nativeObjectPredicateResult } from './native-object-predicate-result.ts';
import { nativeObjectStringResult } from './native-object-string-result.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { nativePrimitiveTextResult } from './native-primitive-text-result.ts';
import { nativeRegExpTestResult } from './native-regexp-test-result.ts';
import { nativeStringBooleanResult } from './native-string-boolean-result.ts';
import { nativeStringNumberResult } from './native-string-number-result.ts';
import {
  nativeTypedArrayIndexResult,
  nativeTypedArrayPredicateResult,
} from './native-typed-array-predicate-result.ts';
import { nativeTypedArrayTextResult } from './native-typed-array-text-result.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native Math functions return numbers whenever their invocation completes. */
const MATH_NUMBER = new Set([
  'Math.abs',
  'Math.acos',
  'Math.acosh',
  'Math.asin',
  'Math.asinh',
  'Math.atan',
  'Math.atan2',
  'Math.atanh',
  'Math.cbrt',
  'Math.ceil',
  'Math.clz32',
  'Math.cos',
  'Math.cosh',
  'Math.exp',
  'Math.expm1',
  'Math.f16round',
  'Math.floor',
  'Math.fround',
  'Math.hypot',
  'Math.imul',
  'Math.log',
  'Math.log1p',
  'Math.log2',
  'Math.log10',
  'Math.max',
  'Math.min',
  'Math.pow',
  'Math.random',
  'Math.round',
  'Math.sign',
  'Math.sin',
  'Math.sinh',
  'Math.sqrt',
  'Math.sumPrecise',
  'Math.tan',
  'Math.tanh',
  'Math.trunc',
]);
const GLOBAL_NUMBER = new Set(['parseFloat', 'parseInt']);
const GLOBAL_STRING = new Set([
  'atob',
  'btoa',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
]);
const GLOBAL_BOOLEAN = new Set(['isFinite', 'isNaN']);
const STATIC_BOOLEAN = new Set([
  'Array.isArray',
  'Number.isFinite',
  'Number.isInteger',
  'Number.isNaN',
  'Number.isSafeInteger',
  'Object.hasOwn',
  'Object.is',
  'Object.isExtensible',
  'Object.isFrozen',
  'Object.isSealed',
  'Reflect.defineProperty',
  'Reflect.deleteProperty',
  'Reflect.isExtensible',
  'Reflect.preventExtensions',
  'Reflect.set',
  'Reflect.setPrototypeOf',
]);
const JSON_CALLABLE_PROTOTYPES = new Set([
  'Function',
  'Function.prototype',
  'Object',
  'Object.prototype',
]);
const SYMBOL_FACTORIES = new Set(['Symbol', 'Symbol.for']);
const JSON_STRINGIFY = 'JSON.stringify';
const JSON_STRINGS = new Set([JSON_STRINGIFY]);
const JSON_OWNERS = new Set(['JSON', JSON_STRINGIFY]);
const REFLECT_OWNER = new Set(['Reflect']);
const MATH_OWNERS = new Set(['Math', 'Reflect']);
const GLOBAL_OWNERS = new Set([
  'globalThis',
  'Reflect',
  ...GLOBAL_NUMBER,
  ...GLOBAL_STRING,
  ...GLOBAL_BOOLEAN,
]);
const STATIC_OWNERS = new Set(['Array', 'Number', 'Object', 'Reflect']);

/** Original native calls and fixed call/apply/bind wrappers retain their primitive result kind. */
export function nativePrimitiveCallHolders(expression: Expression): readonly string[] {
  const call = unwrapped(expression);
  if (!isCallExpression(call)) return [];
  if (stringifyArguments(call, 0) !== undefined && unchangedStringify(call))
    return definitelyUndefinedStringify(call) ? [] : ['String'];
  if (
    nativePrefixArguments(call, MATH_NUMBER, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, MATH_OWNERS)
  )
    return ['Number'];
  if (
    nativePrefixArguments(call, GLOBAL_NUMBER, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, GLOBAL_OWNERS)
  )
    return ['Number'];
  if (
    nativePrefixArguments(call, GLOBAL_STRING, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, GLOBAL_OWNERS)
  )
    return ['String'];
  if (
    nativePrefixArguments(call, GLOBAL_BOOLEAN, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, GLOBAL_OWNERS)
  )
    return ['Boolean'];
  if (
    nativePrefixArguments(call, STATIC_BOOLEAN, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, STATIC_OWNERS)
  )
    return ['Boolean'];
  return nativeAdditionalPrimitiveHolders(call);
}

/** Existing JSON proofs and known native string results contribute their original holder. */
function nativeAdditionalPrimitiveHolders(call: CallExpression): readonly string[] {
  const viewed = nativeDataViewPrimitiveHolders(call);
  if (viewed.length > 0) return viewed;
  if (
    nativeDateOrTypedArrayText(call) ||
    nativeDateJsonResult(call) ||
    nativeArrayJoinResult(call) ||
    nativeNumberTextResult(call) ||
    nativeBooleanTextResult(call) ||
    nativePrimitiveTextResult(call) ||
    nativeObjectStringResult(call)
  )
    return ['String'];
  if (
    nativeStringNumberResult(call) ||
    nativeIndexResult(call) ||
    nativeArrayMutationNumberResult(call) ||
    nativeDateNumberResult(call)
  )
    return ['Number'];
  return nativeObjectPredicateResult(call) ||
    nativeArrayIncludesResult(call) ||
    nativeArrayPredicateResult(call) ||
    nativeTypedArrayPredicateResult(call) ||
    nativeCollectionHasResult(call) ||
    nativeStringBooleanResult(call) ||
    nativeRegExpTestResult(call)
    ? ['Boolean']
    : nativeJsonParsedPrimitiveHolders(call);
}

/** Preserve the existing Date check before the typed-array text supplement. */
function nativeDateOrTypedArrayText(call: CallExpression): boolean {
  return nativeDateStringResult(call) || nativeTypedArrayTextResult(call);
}

/** Native array and typed-array searches retain their Number result in their original order. */
function nativeIndexResult(call: CallExpression): boolean {
  return nativeArrayIndexResult(call) || nativeTypedArrayIndexResult(call);
}

/** Stringify returns either a string or undefined; only successful member reads continue. */
function unchangedStringify(call: CallExpression): boolean {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, JSON_OWNERS) &&
      unchangedNativeBind(callee, call, REFLECT_OWNER)
    );
  }
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const name = frameMemberName(callee);
    if (name === 'call' || name === 'apply')
      return unchangedNativeBind(callee.expression, call, JSON_OWNERS);
  }
  const root = destructuredJsonRoot(callee);
  return unchangedNativeBind(callee, call, JSON_OWNERS, (name) => name === root);
}

/** A selected const destructuring retains the original JSON namespace read. */
function destructuredJsonRoot(value: Expression): Expression | undefined {
  if (!isIdentifier(value)) return undefined;
  const selected = frameBindingOf(value);
  const binding = selected?.binding;
  if (
    binding === undefined ||
    selected?.keys.join('.') !== 'stringify' ||
    !isVariableDeclaration(binding)
  )
    return undefined;
  const initial = binding.initializer === undefined ? undefined : unwrapped(binding.initializer);
  return initial !== undefined && globalPathOf(initial)?.join('.') === 'JSON' ? initial : undefined;
}

/** Keep the native wrapper proof; support a direct source-known destructured alias. */
function stringifyArguments(
  call: CallExpression,
  count: number,
): readonly Expression[] | undefined {
  const native = nativePrefixArguments(call, JSON_STRINGS, count);
  if (native !== undefined) return native;
  const callee = unwrapped(call.expression);
  if (
    destructuredJsonRoot(callee) === undefined ||
    nativeCallableSource(callee).path?.join('.') !== JSON_STRINGIFY
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, count);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** A proven undefined top-level value or synchronous undefined replacer never produces a string. */
function definitelyUndefinedStringify(call: CallExpression): boolean {
  const args = stringifyArguments(call, 2);
  if (args === undefined) return false;
  const [value, replacer] = args;
  if (replacer !== undefined && undefinedReplacer(replacer)) return true;
  if (!definitelyUndefined(replacer)) return false;
  if (value === undefined || definitelyUndefined(value)) return true;
  const source = framedQuietSource(value, undefined, call.end);
  if (source === undefined) return false;
  if (
    isArrowFunction(source) ||
    isFunctionExpression(source) ||
    (isClassExpression(source) &&
      source.heritageClauses === undefined &&
      source.members.length === 0)
  )
    return unchangedNativeBind(source, call, JSON_CALLABLE_PROTOTYPES, { members: true });
  if (WELL_KNOWN_SYMBOLS.has(globalPathOf(source)?.join('.') ?? ''))
    return unchangedNativeBind(source, source, SYMBOL_FACTORIES, { members: true });
  return (
    isCallExpression(source) &&
    SYMBOL_FACTORIES.has(globalPathOf(source.expression)?.join('.') ?? '') &&
    unchangedNativeBind(source.expression, source, SYMBOL_FACTORIES, { members: true })
  );
}

function undefinedReplacer(value: Expression): boolean {
  const candidate = unwrapped(value);
  if (!isArrowFunction(candidate) || isBlock(candidate.body)) return false;
  if (candidate.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true)
    return false;
  return definitelyUndefined(candidate.body);
}

function definitelyUndefined(value: Expression | undefined): boolean {
  if (value === undefined) return true;
  const source = unwrapped(value);
  if (globalPathOf(source)?.join('.') === 'undefined') return true;
  return isVoidExpression(source) && framedQuietPrimitive(source.expression);
}
