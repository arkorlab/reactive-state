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
import { promiseBindingFailure, promiseHandlerFailures } from './write-promise-failures.ts';
import { forwardedPromiseInput } from './write-promise-inputs.ts';
import { type Origin, FRESH, UNKNOWN, alternative, combined } from './write-promise-origins.ts';
import type { AnswerContext, Reached } from './write-recursive-answers.ts';
import { provenPromise } from './write-traced-native-calls.ts';

const REJECT = 'Promise.reject';
const RESOLVE = 'Promise.resolve';
const PROMISE_TYPES = new Set(['Promise', 'PromiseLike']);
const METHODS = new Set(['catch', 'finally', 'then']);
const FACTORIES = new Set([
  'Promise.all',
  'Promise.allSettled',
  'Promise.any',
  'Promise.race',
  'Promise.try',
]);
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
  const chain = promiseChain(start) ?? adoptedFactory(start, awaited, callees);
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

/** A returned native resolve or reject is itself adopted by the enclosing handler. */
function adoptedFactory(
  root: CallExpression,
  awaited: boolean,
  callees: Callees,
): { readonly root: Expression; readonly links: readonly Operation[] } | undefined {
  if (!awaited) return undefined;
  const name = nativePath(root.expression, callees);
  return name === RESOLVE || name === REJECT ? { root, links: [] } : undefined;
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
    if (!isCallExpression(at) || (name !== RESOLVE && name !== REJECT)) return fallback;
    const args = framedArgumentPrefix(at, at.arguments, 1);
    if (args.unknown || args.alternatives !== undefined)
      return { fulfilled: UNKNOWN, rejected: UNKNOWN };
    const [arg] = args.values;
    const origin = supplied(arg, { ...source, awaited: true });
    if (name === REJECT)
      return { rejected: { ...supplied(arg, { ...source, awaited: false }), adopted: origin } };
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
      rejected: alternative(state.rejected, cleanup.rejected),
    };
  }
  const onFulfilled = name === 'then' ? first : undefined;
  const onRejected = name === 'then' ? second : first;
  const accepted = handled(state.fulfilled, onFulfilled, call, read);
  const recovered = handled(state.rejected, onRejected, call, read);
  return {
    fulfilled: alternative(
      accepted === undefined ? state.fulfilled : accepted.fulfilled,
      recovered?.fulfilled,
    ),
    rejected: alternative(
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
  const inputs = origin.alternatives ?? [origin];
  for (const fn of targets.functions) {
    if (!isAnswering(fn)) return { fulfilled: UNKNOWN, rejected: UNKNOWN };
    for (const actual of inputs) {
      const answer = callbackValue(fn, actual, call, read);
      failure = alternative(failure, answer.rejected);
      value = alternative(value, answer.fulfilled);
    }
  }
  return { fulfilled: value, rejected: failure };
}

function callbackValue(
  fn: Answering,
  origin: Origin,
  call: CallExpression,
  read: Read,
): Settlement {
  const bindingInput = origin.changedShell === undefined ? origin.argument : 'unknown';
  const bindings = metadataArguments(fn, [bindingInput], new Map());
  const defaults = metadataDefaults(fn, bindings, {
    provesMembers: (actual, literal) => actual === literal || accessorLiteralArgument(actual),
  });
  const receiver =
    isArrowFunction(fn) && thisOwner(fn) === thisOwner(call) ? read.source.receiver : undefined;
  const context = { receiver, defaults };
  const binding = promiseBindingFailure(fn, bindingInput, defaults);
  if (binding.invalid) return { rejected: binding.unread ? UNKNOWN : FRESH };
  const rawReasons = new Map<Expression, Origin>();
  const settledReasons = new Map<Expression, Origin>();
  const rejected = rejectionArgument(fn, read.callees);
  if (rejected !== undefined) {
    const value = rejected.reason;
    if (value === 'unknown' || binding.unread) return { rejected: UNKNOWN };
    if (value === undefined) return { rejected: FRESH };
    return { rejected: thrown(value) };
  }
  const failures = promiseHandlerFailures(fn);
  let failure: Origin | undefined = binding.unread || failures.unread ? UNKNOWN : undefined;
  for (const value of failures.reasons) failure = alternative(failure, thrown(value));
  const returned = failures.returnsValue
    ? forwarded(read.captures(fn, { ...context, awaited: true }), answersOf(fn), true)
    : undefined;
  const fulfilled = failures.returnsUndefined ? alternative(returned, FRESH) : returned;
  return { fulfilled, rejected: failure };

  function thrown(value: Expression): Origin {
    const raw = reason(value, false);
    return framedQuietData(value) ? raw : { ...raw, adopted: reason(value, true) };
  }

  function reason(value: Expression, awaited: boolean, level = 0): Origin {
    const cache = awaited ? settledReasons : rawReasons;
    const prior = cache.get(value);
    if (prior !== undefined) return prior;
    cache.set(value, UNKNOWN);
    const result = forwarded(
      read.captures(fn, { ...context, awaited }, value),
      [value],
      awaited,
      level,
    );
    cache.set(value, result);
    return result;
  }

  function forwarded(
    reached: Reached,
    values: readonly Expression[],
    awaited: boolean,
    level = 0,
  ): Origin {
    const result = values.length === 1 ? values[0] : 'unknown';
    const source = { ...read.source, awaited };
    return (
      forwardedPromiseInput({
        fn,
        call,
        input: origin,
        source,
        reached,
        values,
        field: reason,
        level,
      }) ?? callbackOrigin(reached, origin, { fn, argument: result, source })
    );
  }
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
  if (reached === 'own' && source.awaited === true && input.adopted !== undefined)
    return input.adopted;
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
