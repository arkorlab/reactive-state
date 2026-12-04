import { type CallExpression, type Expression, isSpreadElement } from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { nativeBoundPrefixArguments, nativePairArguments } from './write-prototype-arguments.ts';

/** Native reflection wrappers retain possible Request body inputs without quiet-evaluation proofs. */

const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const REFLECTION_BINDS: ReadonlySet<string> = new Set(['Reflect', 'Reflect.construct']);
const REQUESTS: ReadonlySet<string> = new Set(['Request']);

interface RequestInputArguments {
  readonly given: readonly Expression[];
  readonly direct: false;
  readonly possible?: readonly Expression[];
}

/** Source-known native construction wrappers preserve original target and list positions. */
export function wrappedRequestInputs(
  call: CallExpression,
  nativePathOf: ((source: Expression) => string | undefined) | undefined,
): RequestInputArguments | undefined {
  const bound = boundCallOf({ expression: nativeCallableSource(call.expression).source });
  if (bound !== undefined && framedNativeConstructor(bound.source, CONSTRUCTS)) {
    if (!unchangedNativeBind(bound.source, bound.binding, REFLECTION_BINDS))
      return possibleBoundInputs(call, bound);
    const given =
      nativePairArguments(call, CONSTRUCTS) ??
      nativeBoundPrefixArguments(call, CONSTRUCTS, 2, bound);
    return given === undefined
      ? possibleBoundInputs(call, bound)
      : constructedInputs(call, given, nativePathOf);
  }
  const given = nativePairArguments(call, CONSTRUCTS);
  if (given !== undefined) return constructedInputs(call, given, nativePathOf);
  const forwarded = framedNativeArguments(call, CONSTRUCTS);
  if (forwarded === undefined || forwarded.constructed || forwarded.applied === undefined)
    return undefined;
  return { given: [], direct: false, possible: [forwarded.applied] };
}

/** A fixed Request target keeps its list; an opaque applied list remains a possible holder. */
function constructedInputs(
  call: CallExpression,
  given: readonly Expression[],
  nativePathOf: ((source: Expression) => string | undefined) | undefined,
): RequestInputArguments | undefined {
  const [target, applied] = given;
  if (target === undefined || applied === undefined) return undefined;
  if (!framedNativeConstructor(target, REQUESTS) && nativePathOf?.(target) !== 'Request')
    return undefined;
  const args = framedAppliedArguments(call, applied);
  return args === undefined
    ? { given: [], direct: false, possible: [applied] }
    : { given: args, direct: false };
}

/** Unread native binding positions retain every original argument without a receiver exclusion. */
function possibleBoundInputs(call: CallExpression, bound: BoundCall): RequestInputArguments {
  return {
    given: [],
    direct: false,
    possible: [...bound.binding.arguments, ...call.arguments].map((value) =>
      isSpreadElement(value) ? value.expression : value,
    ),
  };
}
