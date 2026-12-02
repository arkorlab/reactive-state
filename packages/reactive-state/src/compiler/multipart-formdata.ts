import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedSubclassConstructor } from './framed-constructors.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { constantInitializer, framedNativeConstructor } from './framed-sources.ts';
import { framedCallReturns } from './framed-values.ts';
import { initializerOf } from './framed.ts';
import { memberValues, possibleAwaitedMemberFormData } from './multipart-awaited-member.ts';
import { awaitedFormData, possibleAwaitedFormData } from './multipart-awaited.ts';
import { possibleBodyParserFormData } from './multipart-body-parser.ts';
import { selectedValues } from './multipart-held-paths.ts';
import { possiblePromiseThrows } from './multipart-promise-throws.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/** What the source shows of a body as a native `FormData`: constructed, awaited, held or returned. */

const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const FORM_DATA: ReadonlySet<string> = new Set(['FormData']);

/** Native FormData identity keeps priority beside a source-known local class's possible native base. */
export function formDataConstructor(target: Expression): boolean {
  if (framedNativeConstructor(target, FORM_DATA) || framedSubclassConstructor(target, FORM_DATA))
    return true;
  const source = nativeCallableSource(target).source;
  if (!isCallExpression(source)) return false;
  const bound = boundCallOf({ expression: source });
  return (
    bound !== undefined &&
    framedNativeConstructor(bound.source, FORM_DATA) &&
    unchangedNativeBind(bound.source, bound.binding, FORM_DATA)
  );
}

/**
 * Whether a body is FormData the code makes by a shape the reading of the body's variables
 * (`multipart-readings.ts`) does not name: a native constructor, however it is aliased, bound or
 * reflected, a subclass of one, an `await` of a request's `formData()`, a member or a helper's
 * return — through the constants it follows, never through a variable written again, whose value
 * at the construction that reading finds.
 */
export function constructsFormData(
  node: Expression,
  seen: Set<Expression>,
  possible = false,
): boolean {
  const value = constantOf(node, seen);
  if (seen.has(value)) return false;
  // One visited set for the whole question: what it asks is whether any path reaches a `FormData`,
  // so a value reached twice, by a diamond of conditionals or aliases, is read once.
  seen.add(value);
  if (
    awaitedFormData(value) ||
    (possible &&
      (possibleAwaitedFormData(value, possiblePromiseThrows) || possibleBodyParserFormData(value)))
  )
    return true;
  const alternatives = selectedValues(value);
  if (alternatives !== undefined) {
    return alternatives.some((each) => constructsFormData(each, seen, possible));
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    return (
      (possible &&
        possibleAwaitedMemberFormData(value, (answer) => constructsFormData(answer, seen, true))) ||
      memberValues(value).some((answer) => constructsFormData(answer, seen, possible))
    );
  }
  if (isCallExpression(value)) {
    const target = nativePairArguments(value, CONSTRUCTS)?.[0];
    if (target !== undefined && formDataConstructor(target)) return true;
    return (framedCallReturns(value, frameDeclarationOf) ?? []).some((answer) =>
      constructsFormData(answer, seen, possible),
    );
  }
  return isNewExpression(value) && formDataConstructor(value.expression);
}

/** What a body's aliases are initialized to, where they are constants, while following no cycle. */
function constantOf(node: Expression, seen: Set<Expression>): Expression {
  let value = unwrapped(node);
  while (isIdentifier(value) && !seen.has(value)) {
    const declared = constantInitializer(value);
    if (declared === undefined) {
      break;
    }
    seen.add(value);
    value = unwrapped(declared);
  }
  return value;
}

/** What a body's or options' aliases are initialized from, while following no cycle. */
export function declaredOf(node: Expression, seen: Set<Expression>): Expression {
  let value = unwrapped(node);
  while (isIdentifier(value) && !seen.has(value)) {
    const declared = initializerOf(value);
    if (declared === undefined) {
      break;
    }
    seen.add(value);
    value = unwrapped(declared);
  }
  return value;
}
