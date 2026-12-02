import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isGetAccessorDeclaration,
  isIdentifier,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

import { isAnswering, parametersOf } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { functionNodes } from './cross-functions.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import type { CallFrame } from './write-call-frames.ts';
import { declaringOf } from './write-declarations.ts';

export interface CollectionHelper {
  readonly actual: Identifier;
  readonly formal: Identifier;
  readonly fn: Node;
  readonly call: CallExpression;
}

/** Each collection handed whole to a written local helper, in its exact invocation. */
const HELPERS = new WeakMap<CallExpression, readonly CollectionHelper[]>();

export function collectionHelpers(call: CallExpression): readonly CollectionHelper[] {
  const found = HELPERS.get(call);
  if (found !== undefined) return found;
  const links = helperLinks(call);
  HELPERS.set(call, links);
  return links;
}

/** Actuals before an unresolved spread keep their positions across the helper boundary. */
function fixedActuals(call: CallExpression): readonly Expression[] {
  if (!call.arguments.some((argument) => isSpreadElement(argument))) return call.arguments;
  const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
  return prefix.values.slice(0, prefix.knownLength ?? prefix.values.length);
}

function helperLinks(call: CallExpression): readonly CollectionHelper[] {
  const callee = unwrapped(call.expression);
  if (!isIdentifier(callee)) return [];
  const declared = declaringOf(callee);
  if (declared?.own === undefined && declared?.variable?.initializer === undefined) return [];
  const given = fixedActuals(call).map((argument) => unwrapped(argument));
  if (given.every((argument) => !isIdentifier(argument))) return [];
  const links: CollectionHelper[] = [];
  for (const fn of functionNodes(callee)) {
    if (
      !isAnswering(fn) ||
      fn.body === undefined ||
      (!isArrowFunction(fn) && !isGetAccessorDeclaration(fn) && fn.asteriskToken !== undefined)
    )
      continue;
    for (const [slot, formal] of parametersOf(fn).entries()) {
      const actual = given[slot];
      if (
        actual !== undefined &&
        isIdentifier(actual) &&
        isIdentifier(formal.name) &&
        formal.dotDotDotToken === undefined
      ) {
        links.push({ actual, formal: formal.name, fn, call });
      }
    }
  }
  return links;
}

/** Each frame keeps the listed actuals at this site, including payloads in other formals. */
export function helperFrame(
  helper: CollectionHelper,
  outer: CallFrame | undefined,
): CallFrame | undefined {
  for (let active = outer; active !== undefined; active = active.outer) {
    if (active.fn === helper.fn && active.call.call === helper.call) return undefined;
  }
  return {
    fn: helper.fn,
    call: { call: helper.call, borrowed: false },
    held: outer?.held ?? (() => []),
    ...(outer !== undefined && { outer }),
  };
}
