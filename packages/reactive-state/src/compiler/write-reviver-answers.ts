import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
  isTaggedTemplateExpression,
  SyntaxKind,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { answersLater, type Answering } from './answers.ts';
import { jsonReviverCall, tagArguments } from './argument-native-calls.ts';
import { thisOwner } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { calledNative } from './framed-native-calls.ts';
import { constantOrigin, framedNativeConstructor } from './framed-sources.ts';
import { omittedArgument } from './input-bindings.ts';
import { metadataCallee } from './input-callees.ts';
import { reviverDefaults, skipsReviver } from './input-native-callbacks.ts';
import type { Callees } from './write-handed-formals.ts';
import type { Source } from './write-origin-values.ts';
import type { AnswerContext } from './write-recursive-answers.ts';

const PARSER = 'JSON.parse';
const PARSE = new Set([PARSER]);
const APPLY = new Set(['Reflect.apply']);
interface ParseCall {
  readonly args: readonly Expression[] | undefined;
}
const NO_ARGUMENTS = { args: [] };
const UNREAD = { args: undefined };
const PARSE_CALLS = new WeakMap<CallExpression, ParseCall | null>();

/** JSON supplies fresh inputs, but a source reviver can replace them with a captured value. */
export function reviverKeepsFormal(
  call: Expression,
  { deep, receiver }: Source,
  pathOf: Callees['nativePathOf'],
  captured: (fn: Answering, context: AnswerContext) => boolean,
): boolean | undefined {
  if (isNewExpression(call) && framedNativeConstructor(call.expression, PARSE)) return false;
  if (!isCallExpression(call) && !isTaggedTemplateExpression(call)) return undefined;
  const given = parseArguments(call, pathOf);
  if (given === undefined) return undefined;
  if (given.args === undefined) return true;
  const { input, decision: reviver } = jsonReviverCall(
    call,
    (value) => metadataCallee(value, 'captures'),
    given.args,
  );
  if (skipsReviver(input) || reviver.kind === 'accepted') return false;
  if (reviver.kind === 'rejected') return true;
  const { fn } = reviver;
  if (!deep && answersLater(fn)) return false;
  const lexical = isArrowFunction(fn) && thisOwner(fn) === thisOwner(call) ? receiver : undefined;
  return captured(fn, { defaults: reviverDefaults(fn, input), receiver: lexical });
}

/** Identify the native parser and its own argument positions before selecting the reviver. */
function parseArguments(
  call: CallExpression | TaggedTemplateExpression,
  pathOf: Callees['nativePathOf'],
): ParseCall | undefined {
  if (isTaggedTemplateExpression(call)) {
    return pathOf(call.tag) === PARSER || framedNativeConstructor(call.tag, PARSE)
      ? { args: tagArguments(call) }
      : undefined;
  }
  if (pathOf(call.expression) === PARSER) return { args: call.arguments };
  let parsed = PARSE_CALLS.get(call);
  if (parsed === undefined) {
    parsed = normalizedParse(call) ?? null;
    PARSE_CALLS.set(call, parsed);
  }
  return parsed ?? undefined;
}

/** Apply, call and bound functions forward their own fixed slots to the parser. */
function normalizedParse(call: CallExpression): ParseCall | undefined {
  const frame = framedNativeArguments(call, PARSE);
  if (frame !== undefined) {
    if (frame.constructed) return NO_ARGUMENTS;
    if (frame.args !== undefined) return frame;
    const list = frame.applied;
    return list !== undefined &&
      (omittedArgument(list, new Map()) || constantOrigin(list)?.kind === SyntaxKind.NullKeyword)
      ? NO_ARGUMENTS
      : UNREAD;
  }
  const nested = calledNative(call, PARSE);
  if (nested !== undefined) return nested;
  return unresolvedParseWrapper(call) ? UNREAD : undefined;
}

/** A known target with an unread wrapper prefix can still invoke a capturing reviver. */
function unresolvedParseWrapper(call: CallExpression): boolean {
  const [target] = call.arguments;
  if (framedNativeConstructor(call.expression, APPLY))
    return target !== undefined && framedNativeConstructor(target, PARSE);
  const member = constantOrigin(call.expression);
  if (
    member === undefined ||
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member))
  )
    return false;
  const method = frameMemberName(member);
  return (
    (method === 'apply' || method === 'call') && framedNativeConstructor(member.expression, PARSE)
  );
}
