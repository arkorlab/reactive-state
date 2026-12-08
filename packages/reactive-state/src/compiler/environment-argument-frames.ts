import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isOmittedExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { WriteReading } from './cross-write-types.ts';
import { environmentProcessSource } from './environment-process-source.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { framedCallSource } from './framed-values.ts';

const LIMIT = 2048;

const RECEIVER_SLOT = 3;
const RELEVANT_SLOTS = 4;

type Source = NonNullable<ReturnType<typeof framedCallSource>>;
interface State {
  overflow: boolean;
  process: boolean;
}
interface Context {
  helper: CallExpression;
  source: Source;
  receiver: boolean;
  state: State;
  resolver: WriteReading | undefined;
}

/** Synchronous source-written tuple helpers retain their original possible argument nodes. */
export function environmentArgumentFrames(
  args: readonly Expression[],
  receiver: boolean,
  resolver?: WriteReading,
): readonly (readonly Expression[])[] | undefined {
  const first = args[0];
  if (first === undefined || !isSpreadElement(first)) return [args];
  const helper = unwrapped(first.expression);
  if (!isCallExpression(helper)) return [args];
  const source = framedCallSource(helper, frameDeclarationOf);
  if (source === undefined) return [args];
  const state: State = { overflow: false, process: false };
  const context: Context = { helper, source, receiver, state, resolver };
  const found: Expression[][] = [];
  for (const returned of source.returned) {
    const array = unwrapped(returned);
    if (!isArrayLiteralExpression(array)) return undefined;
    const prefixes = tupleFrames(array.elements, context);
    if (prefixes === undefined) return undefined;
    if (!state.overflow) {
      found.push(...prefixes.map((prefix) => [...prefix, ...args.slice(1)]));
      if (found.length > LIMIT) {
        state.overflow = true;
        found.length = 0;
      }
    }
  }
  return state.overflow && state.process ? undefined : found;
}

/** Expand only original, source-written tuple elements and their actual arguments. */
function tupleFrames(
  elements: readonly Expression[],
  context: Context,
): Expression[][] | undefined {
  let prefixes: Expression[][] = [[]];
  for (const [index, item] of elements.slice(0, RELEVANT_SLOTS).entries()) {
    if (isSpreadElement(item) || isOmittedExpression(item)) return undefined;
    const values = framedFactoryArguments(item, context.helper, context.source.fn, {
      resolve: frameDeclarationOf,
      given: context.source.given,
    });
    if (
      (index === 0 || (index === RECEIVER_SLOT && context.receiver)) &&
      values.some(
        (value) => environmentProcessSource(value, 'process', context.resolver) === 'process',
      )
    )
      context.state.process = true;
    if (context.state.overflow) continue;
    prefixes = prefixes.flatMap((prefix) => values.map((value) => [...prefix, value]));
    if (prefixes.length > LIMIT) {
      context.state.overflow = true;
      prefixes = [];
    }
  }
  return prefixes;
}
