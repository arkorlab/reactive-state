import {
  type CallExpression,
  type Expression,
  type Node,
  SyntaxKind,
  isArrowFunction,
  isBlock,
  isReturnStatement,
  isThrowStatement,
  isAwaitExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { thisOwner } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf, frameMemberName, frameTypeOf } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { type MetadataArgument, metadataArguments } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { answersOf } from './kept-code.ts';
import { namesLocalMemberType } from './local-type-reading.ts';
import { nonCallableWritten } from './throw-collections.ts';
import type { Callees } from './write-handed-formals.ts';
import type { Source } from './write-origin-values.ts';
import type { AnswerContext, Reached } from './write-recursive-answers.ts';
import { provenPromise } from './write-traced-native-calls.ts';

const REJECT = 'Promise.reject';
const PROMISE_TYPES = new Set(['Promise', 'PromiseLike']);
const METHODS = new Set(['catch', 'finally', 'then']);
const FACTORIES = new Set([
  'Promise.all',
  'Promise.allSettled',
  'Promise.any',
  'Promise.race',
  'Promise.try',
]);
const FRESH = { reached: 'none', sources: [], argument: undefined } as const;
const UNKNOWN = { reached: 'formal', sources: [], argument: 'unknown' } as const;
interface Origin {
  readonly reached: 'formal' | 'none';
  readonly sources: readonly Source[];
  readonly argument: MetadataArgument;
}
interface Settlement {
  readonly fulfilled?: Origin | undefined;
  readonly rejected?: Origin | undefined;
}
interface Operation {
  readonly name: string;
  readonly call: CallExpression;
}
interface Read {
  readonly source: Source;
  readonly callees: Callees;
  readonly captures: (fn: Node, context: AnswerContext, value?: Expression) => Reached;
}

/** A continuation creates a new promise. Awaiting it reads only the handlers whose channel may run. */
export function promiseContinuationAnswers(
  node: Expression,
  source: Source,
  callees: Callees,
  captures: Read['captures'],
): Origin | undefined {
  const awaited = isAwaitExpression(node) || source.awaited === true;
  const start = isAwaitExpression(node)
    ? (constantOrigin(node.expression) ?? unwrapped(node.expression))
    : node;
  if (!isCallExpression(start)) return undefined;
  const chain = promiseChain(start);
  if (chain === undefined) return undefined;
  const read = { source, callees, captures };
  let state = promiseRoot(chain.root, read);
  if (state === undefined) {
    if (!promiseInput(chain.root)) return undefined;
    state = { fulfilled: UNKNOWN, rejected: UNKNOWN };
  }
  if (callees.nativeOpen('Promise')) return UNKNOWN;
  if (!awaited && !source.deep) return FRESH;
  for (const op of chain.links.toReversed()) state = continued(state, op, read);
  return (awaited ? state.fulfilled : combined(state.fulfilled, state.rejected)) ?? FRESH;
}

function promiseChain(
  start: CallExpression,
): { readonly root: Expression; readonly links: readonly Operation[] } | undefined {
  const links: Operation[] = [];
  const seen = new Set<Expression>();
  let at: Expression = start;
  while (isCallExpression(at) && !seen.has(at)) {
    seen.add(at);
    const method = unwrapped(at.expression);
    if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) break;
    const name = frameMemberName(method);
    if (name === undefined || !METHODS.has(name)) break;
    const receiver = unwrapped(method.expression);
    if (isIdentifier(receiver) && (framedHeldValues(receiver, [name], at)?.held.length ?? 0) > 0)
      return undefined;
    links.push({ name, call: at });
    const resolved = constantOrigin(receiver);
    at =
      resolved !== undefined && (isCallExpression(resolved) || isNewExpression(resolved))
        ? resolved
        : receiver;
  }
  return links.length === 0 ? undefined : { root: at, links };
}

/** Unknown outcomes of a written native promise still enter its continuation. */
function promiseInput(value: Expression): boolean {
  const typed = frameTypeOf(value);
  if (typed !== undefined && namesLocalMemberType(typed.type, typed.keys, PROMISE_TYPES))
    return true;
  return provenPromise(value, (leaf) => [constantOrigin(leaf) ?? unwrapped(leaf)], new Set());
}

function nativePath(callee: Expression, callees: Callees): string | undefined {
  return callees.nativePathOf(callee) ?? globalPathOf(callee)?.join('.');
}

function otherPromise(name: string, node: Expression): boolean {
  return (name === 'Promise' && isNewExpression(node)) || FACTORIES.has(name);
}

/** Native resolve supplies its first input; reject passes that input to a rejection handler. */
function promiseRoot(value: Expression, { source, callees }: Read): Settlement | undefined {
  let at = value;
  let fallback: Settlement | undefined;
  const seen = new Set<Expression>();
  while ((isCallExpression(at) || isNewExpression(at)) && !seen.has(at)) {
    seen.add(at);
    const name = nativePath(at.expression, callees);
    if (name === undefined) return fallback;
    if (otherPromise(name, at)) return { fulfilled: UNKNOWN, rejected: UNKNOWN };
    if (!isCallExpression(at) || (name !== 'Promise.resolve' && name !== REJECT)) return fallback;
    const args = framedArgumentPrefix(at, at.arguments, 1);
    if (args.unknown || args.alternatives !== undefined)
      return { fulfilled: UNKNOWN, rejected: UNKNOWN };
    const [arg] = args.values;
    const origin = supplied(arg, source);
    if (name === REJECT) return { rejected: origin };
    if (arg === undefined || framedQuietData(arg)) return { fulfilled: origin };
    fallback = { fulfilled: origin, rejected: UNKNOWN };
    at = constantOrigin(arg) ?? unwrapped(arg);
  }
  return fallback;
}

function supplied(arg: Expression | undefined, source: Source): Origin {
  return arg === undefined
    ? FRESH
    : { reached: 'none', sources: [{ ...source, node: arg }], argument: arg };
}

/** An omitted or non-callable handler leaves its channel intact. A finalizer preserves fulfillment. */
function continued(state: Settlement, { name, call }: Operation, read: Read): Settlement {
  const args = framedArgumentPrefix(call, call.arguments, 2);
  if (args.unknown || args.alternatives !== undefined)
    return { fulfilled: UNKNOWN, rejected: UNKNOWN };
  const [first, second] = args.values;
  if (name === 'finally') {
    const cleanup = handled(FRESH, first, call, read);
    if (cleanup === undefined) return state;
    return {
      fulfilled: cleanup.fulfilled === undefined ? undefined : state.fulfilled,
      rejected: combined(state.rejected, cleanup.rejected),
    };
  }
  const onFulfilled = name === 'then' ? first : undefined;
  const onRejected = name === 'then' ? second : first;
  const accepted = handled(state.fulfilled, onFulfilled, call, read);
  const recovered = handled(state.rejected, onRejected, call, read);
  return {
    fulfilled: combined(
      accepted === undefined ? state.fulfilled : accepted.fulfilled,
      recovered?.fulfilled,
    ),
    rejected: combined(
      recovered === undefined ? state.rejected : recovered.rejected,
      accepted?.rejected,
    ),
  };
}

function handled(
  origin: Origin | undefined,
  handler: Expression | undefined,
  call: CallExpression,
  read: Read,
): Settlement | undefined {
  if (
    origin === undefined ||
    handler === undefined ||
    nonCallableWritten(handler, constantInitializer)
  )
    return undefined;
  const targets = read.callees.functionsOf(handler, []);
  if (targets.unread || targets.functions.length === 0)
    return { fulfilled: UNKNOWN, rejected: UNKNOWN };
  let value: Origin | undefined;
  let failure: Origin | undefined;
  for (const fn of targets.functions) {
    if (!isAnswering(fn)) return { fulfilled: UNKNOWN, rejected: UNKNOWN };
    const answer = callbackValue(fn, origin, call, read);
    failure = combined(failure, answer.rejected);
    value = combined(value, answer.fulfilled);
  }
  return { fulfilled: value, rejected: failure };
}

function callbackValue(
  fn: Answering,
  origin: Origin,
  call: CallExpression,
  read: Read,
): Settlement {
  const bindings = metadataArguments(fn, [origin.argument], new Map());
  const defaults = metadataDefaults(fn, bindings, {
    provesMembers: (actual, literal) => actual === literal || accessorLiteralArgument(actual),
  });
  const receiver =
    isArrowFunction(fn) && thisOwner(fn) === thisOwner(call) ? read.source.receiver : undefined;
  const context = { receiver, defaults };
  const rejected = rejectionArgument(fn, read.callees);
  if (rejected !== undefined) {
    const value = rejected.reason;
    if (value === 'unknown') return { rejected: UNKNOWN };
    if (value === undefined) return { rejected: FRESH };
    return {
      rejected: callbackOrigin(read.captures(fn, context, value), origin, {
        fn,
        argument: value,
        source: read.source,
      }),
    };
  }
  const returns = answersOf(fn);
  const argument = returns.length === 1 ? returns[0] : 'unknown';
  const late = fn.body !== undefined && isBlock(fn.body) && fn.body.statements.length > 1;
  const failure = late || returns.some((each) => !framedQuietData(each)) ? UNKNOWN : undefined;
  return {
    fulfilled: callbackOrigin(read.captures(fn, context), origin, {
      fn,
      argument,
      source: read.source,
    }),
    rejected: failure,
  };
}

function callbackOrigin(
  reached: Reached,
  input: Origin,
  {
    fn,
    argument,
    source,
  }: { readonly fn: Answering; readonly argument: MetadataArgument; readonly source: Source },
): Origin {
  if (typeof argument === 'object') {
    const value = unwrapped(argument);
    if (value.kind === SyntaxKind.ThisKeyword && !isArrowFunction(fn)) return FRESH;
    if (reached === 'formal' && isIdentifier(value)) {
      const binding = frameDeclarationOf(value);
      if (binding !== undefined && (binding.pos < fn.pos || binding.end > fn.end))
        return supplied(value, source);
    }
  }
  if (reached === 'formal') return UNKNOWN;
  if (reached === 'own') return input;
  return { ...FRESH, argument };
}

/** A handler that only throws or returns a native rejection cannot fulfill the next promise. */
function rejectionArgument(
  fn: Answering,
  callees: Callees,
): { readonly reason: MetadataArgument } | undefined {
  const { body } = fn;
  if (body === undefined) return undefined;
  const first = isBlock(body) && body.statements.length === 1 ? body.statements[0] : body;
  if (first === undefined) return undefined;
  if (isThrowStatement(first)) return { reason: first.expression };
  const output = isReturnStatement(first) ? first.expression : body;
  if (output === undefined || isBlock(output)) return undefined;
  const call = unwrapped(output);
  if (!isCallExpression(call) || nativePath(call.expression, callees) !== REJECT) return undefined;
  const given = framedArgumentPrefix(call, call.arguments, 1);
  return {
    reason: given.unknown || given.alternatives !== undefined ? 'unknown' : given.values[0],
  };
}

function combined(first: Origin | undefined, second: Origin | undefined): Origin | undefined {
  if (first === undefined || second === undefined || first === second) return first ?? second;
  if (first.reached === 'formal' || second.reached === 'formal') return UNKNOWN;
  const sources = new Map(
    [...first.sources, ...second.sources].map((source) => [source.node, source]),
  );
  return {
    reached: 'none',
    sources: [...sources.values()],
    argument: first.argument === second.argument ? first.argument : 'unknown',
  };
}
