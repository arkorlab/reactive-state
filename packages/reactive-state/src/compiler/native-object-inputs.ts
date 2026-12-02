import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  type NewExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { BUILT_INS } from './built-ins.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { assignedTo } from './write-declarations.ts';
import { nativeBoundPrefixArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native Object retains its first input only where its own constructor identity is preserved. */

const OBJECTS: ReadonlySet<string> = new Set(['Object']);
const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const APPLIES: ReadonlySet<string> = new Set(['Reflect.apply']);
const REFLECTORS = new Set(CONSTRUCTS);
for (const name of APPLIES) REFLECTORS.add(name);
const REFLECTION_BINDS: ReadonlySet<string> = new Set(['Reflect', ...REFLECTORS]);
const REFLECTED = { slots: 3 } as const;

/** Direct calls, constructions and fixed native wrappers select the original first input. */
export function nativeObjectInput(value: Expression): Expression | undefined {
  if (!isCallExpression(value) && !isNewExpression(value)) return undefined;
  if (isCallExpression(value)) {
    const reflected = reflectedObjectInput(value);
    if (reflected !== undefined) return reflected;
  }
  const binding = boundCallOf(value);
  if (binding !== undefined && !unchangedNativeBind(binding.source, binding.binding, OBJECTS))
    return undefined;
  if (isCallExpression(value)) return nativePrefixArguments(value, OBJECTS, 1)?.[0];
  const bound = nativeBoundPrefixArguments(value, OBJECTS, 1);
  if (bound !== undefined) return bound[0];
  return framedNativeConstructor(value.expression, OBJECTS)
    ? fixedFirst(value, value.arguments ?? [])
    : undefined;
}

/** Native reflection wrappers retain their source frame before Object inputs are selected. */
function reflectedObjectInput(call: CallExpression): Expression | undefined {
  const binding = boundCallOf(call);
  if (
    binding !== undefined &&
    framedNativeConstructor(binding.source, REFLECTORS) &&
    !unchangedNativeBind(binding.source, binding.binding, REFLECTION_BINDS)
  )
    return undefined;
  const construction = nativePrefixArguments(call, CONSTRUCTS, 2);
  if (construction !== undefined) {
    const original = nativePrefixArguments(call, CONSTRUCTS, REFLECTED.slots);
    return reflectedInput(call, construction, original?.[2]);
  }
  const applied = nativePrefixArguments(call, APPLIES, REFLECTED.slots);
  return applied === undefined ? undefined : appliedInput(call, applied);
}

/** Reflect.construct's default Object newTarget preserves identity; a known other constructor does not. */
function reflectedInput(
  call: CallExpression,
  given: readonly Expression[],
  actualTarget: Expression | undefined,
): Expression | undefined {
  const prefix = framedArgumentPrefix(call, given, 2);
  const [target, list] = prefix.values;
  if (
    target === undefined ||
    list === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0 ||
    !framedNativeConstructor(target, OBJECTS)
  )
    return undefined;
  if (actualTarget !== undefined && knownOtherNewTarget(actualTarget)) return undefined;
  const input = framedAppliedArguments(call, list);
  return input === undefined ? undefined : fixedFirst(call, input);
}

/** Nested native applies keep their original lists and stop at a concrete Object operation. */
function appliedInput(
  call: CallExpression,
  initial: readonly Expression[],
): Expression | undefined {
  let given = initial;
  const seen = new Set<Expression>();
  for (;;) {
    const [target, , list] = given;
    if (target === undefined || list === undefined || seen.has(list)) return undefined;
    seen.add(list);
    const actual = framedAppliedArguments(call, list);
    if (actual === undefined) return undefined;
    if (framedNativeConstructor(target, OBJECTS)) return fixedFirst(call, actual);
    if (framedNativeConstructor(target, CONSTRUCTS)) {
      const original = framedArgumentPrefix(call, actual, REFLECTED.slots);
      return reflectedInput(call, actual, original.values[2]);
    }
    if (!framedNativeConstructor(target, APPLIES)) return undefined;
    const prefix = framedArgumentPrefix(call, actual, REFLECTED.slots);
    if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
    given = prefix.values;
  }
}

/** A known non-Object newTarget cannot preserve the input; an opaque one may still be Object. */
function knownOtherNewTarget(value: Expression): boolean {
  if (framedNativeConstructor(value, OBJECTS)) return false;
  const source = framedQuietSource(value) ?? unwrapped(value);
  const global = globalPathOf(source)?.join('.') ?? '';
  if (global === 'Object') return false;
  if (BUILT_INS.has(global) || framedQuietPrimitive(source)) return true;
  if (isClassExpression(source) || isFunctionExpression(source)) return true;
  if (!isIdentifier(source)) return false;
  const declared = frameDeclarationOf(source);
  return (
    declared !== undefined &&
    (isClassDeclaration(declared) || isFunctionDeclaration(declared)) &&
    assignedTo(declared, source).length === 0
  );
}

/** Later ignored arguments never shift a known first input past a consumed unknown spread. */
function fixedFirst(
  call: CallExpression | NewExpression,
  given: readonly Expression[],
): Expression | undefined {
  const prefix = framedArgumentPrefix(call, given, 1);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[0];
}

/** The input boundary remains separate from result members for a later primitive-box proof. */
export function convertedOrigin<
  T extends {
    readonly path: readonly string[];
    readonly returned?: readonly string[];
    readonly thrown?: readonly string[];
    readonly rejected?: readonly string[];
  },
>(each: T, path: readonly string[]): T {
  if (
    each.returned !== undefined ||
    each.thrown !== undefined ||
    each.rejected !== undefined ||
    each.path.length < path.length ||
    path.some((key, index) => each.path[each.path.length - path.length + index] !== key)
  )
    return each;
  return { ...each, objectInput: each.path.slice(0, each.path.length - path.length) };
}
