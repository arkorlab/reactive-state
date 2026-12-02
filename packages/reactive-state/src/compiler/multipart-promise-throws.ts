import {
  type CallExpression,
  type Expression,
  type Node,
  type ParameterDeclaration,
  type NewExpression,
  SyntaxKind,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isExpression,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isThrowStatement,
  isTypeNode,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { eventPromiseExecutorInputs, eventThenableInputs } from './event-promise-executors.ts';
import { nativePromiseReceiver } from './event-promise-then-answers.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { possiblePromiseValue } from './multipart-awaited.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { takenApart } from './write-binding-paths.ts';
import { declaringOf, type Keys } from './write-declarations.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';

const PROMISE: ReadonlySet<string> = new Set(['Promise']);
const REJECT: ReadonlySet<string> = new Set(['Promise.reject']);
const CONTINUATIONS: ReadonlySet<string> = new Set(['catch', 'finally', 'then']);
const LIMIT = { visits: 2048, candidates: 2048 } as const;

/** Written throws from called Promise helpers and executor/continuation bodies may be reasons. */
export function possiblePromiseThrows(value: Expression): readonly Expression[] | undefined {
  return inspectPromiseThrows(value, { visits: 0, active: new Set() });
}

/** Native receivers and a source-known async function both create Promise continuations. */
function possiblePromiseReceiver(value: Expression): boolean {
  if (nativePromiseReceiver(value)) return true;
  return possiblePromiseValue(value, (candidate) => {
    if (nativePromiseReceiver(candidate)) return true;
    const source = unwrapped(candidate);
    if (!isCallExpression(source)) return false;
    return functionSources(source.expression).functions.some((fn) => {
      return (
        isAnswering(fn) &&
        fn.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true
      );
    });
  });
}

/** Nested rejection sources share the original work budget and stop source cycles. */
function inspectPromiseThrows(
  value: Expression,
  budget: ThrowBudget,
): readonly Expression[] | undefined {
  const call = unwrapped(value);
  if (budget.active.has(call)) return undefined;
  budget.active.add(call);
  const result = promiseThrowSources(call, budget);
  budget.active.delete(call);
  return result;
}

/** Inspect the callable, executor or continuation inputs of one Promise source. */
function promiseThrowSources(
  call: Expression,
  budget: ThrowBudget,
): readonly Expression[] | undefined {
  if (!isCallExpression(call) && !isNewExpression(call)) return [];
  const sources: Expression[] = [];
  let fulfilled: Expression | undefined;
  let fulfillmentHandler: Expression | undefined;
  let rejected: Expression | undefined;
  let rejectionHandler: Expression | undefined;
  if (isNewExpression(call)) {
    if (framedNativeConstructor(call.expression, PROMISE) && call.arguments?.[0] !== undefined)
      sources.push(call.arguments[0]);
  } else {
    sources.push(call.expression);
    const member = unwrapped(call.expression);
    if (
      (isPropertyAccessExpression(member) || isElementAccessExpression(member)) &&
      CONTINUATIONS.has(frameMemberName(member) ?? '') &&
      possiblePromiseReceiver(member.expression)
    ) {
      const prefix = framedArgumentPrefix(call, call.arguments, 2);
      sources.push(...prefix.values, ...(prefix.alternatives ?? []));
      if (frameMemberName(member) === 'then') {
        fulfilled = member.expression;
        fulfillmentHandler = prefix.values[0];
        rejected = member.expression;
        rejectionHandler = prefix.values[1];
      } else if (frameMemberName(member) === 'catch') {
        rejected = member.expression;
        rejectionHandler = prefix.values[0];
      }
    }
  }
  return sourceThrows(
    sources,
    { call, fulfilled, fulfillmentHandler, rejected, rejectionHandler },
    budget,
  );
}

/** Walk written bodies with a shared budget across all source-known callback alternatives. */
function sourceThrows(
  sources: readonly Expression[],
  origin: {
    readonly call: CallExpression | NewExpression;
    readonly fulfilled: Expression | undefined;
    readonly fulfillmentHandler: Expression | undefined;
    readonly rejected: Expression | undefined;
    readonly rejectionHandler: Expression | undefined;
  },
  budget: ThrowBudget,
): readonly Expression[] | undefined {
  const values: Expression[] = [];
  for (const source of sources) {
    const direct =
      isCallExpression(origin.call) && source === origin.call.expression ? origin.call : undefined;
    const isRejected = source === origin.rejectionHandler && origin.rejected !== undefined;
    const fulfillment = source === origin.fulfillmentHandler ? origin.fulfilled : undefined;
    const receiver = isRejected ? origin.rejected : fulfillment;
    const thrown = sourceBodyThrows(source, { direct, receiver, rejected: isRejected }, budget);
    if (thrown === undefined) return undefined;
    if (values.length + thrown.length > LIMIT.candidates) return undefined;
    values.push(...thrown);
  }
  return values;
}

/** A source may name several callable bodies, all subject to the same budget. */
function sourceBodyThrows(
  source: Expression,
  origin: {
    readonly direct: CallExpression | undefined;
    readonly receiver: Expression | undefined;
    readonly rejected: boolean;
  },
  budget: ThrowBudget,
): readonly Expression[] | undefined {
  const values: Expression[] = [];
  for (const fn of functionSources(source).functions) {
    if (!isAnswering(fn) || fn.body === undefined || generator(fn)) continue;
    const thrown = writtenThrows(
      fn.body,
      [{ fn, call: origin.direct, receiver: origin.receiver, rejected: origin.rejected }],
      budget,
    );
    if (thrown === undefined) return undefined;
    if (values.length + thrown.length > LIMIT.candidates) return undefined;
    values.push(...thrown);
  }
  return values;
}

interface ThrowBudget {
  visits: number;
  readonly active: Set<Expression>;
}

interface ThrowFrame {
  readonly fn: Node;
  readonly call: CallExpression | undefined;
  readonly receiver: Expression | undefined;
  readonly rejected: boolean;
}

interface ThrowVisit {
  readonly node: Node;
  readonly frames: readonly ThrowFrame[];
}

/** Written throw operands are possible even when local control flow catches them. */
function writtenThrows(
  body: Node,
  frames: readonly ThrowFrame[],
  budget: ThrowBudget,
): readonly Expression[] | undefined {
  const pending: ThrowVisit[] = [{ node: body, frames }];
  const values: Expression[] = [];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    const { node } = visit;
    budget.visits += 1;
    if (budget.visits > LIMIT.visits) return undefined;
    if (deferred(node)) continue;
    if (isCallExpression(node)) pending.push(...calledBodies(node, visit.frames));
    if (isThrowStatement(node)) {
      const thrown = throwArguments(node.expression, visit.frames, budget);
      if (thrown === undefined) return undefined;
      values.push(...thrown);
      if (values.length > LIMIT.candidates) return undefined;
    }
    node.forEachChild((child) => {
      pending.push({ node: child, frames: visit.frames });
    });
  }
  return values;
}

/** Follow source-known functions invoked by this body. */
function calledBodies(call: CallExpression, frames: readonly ThrowFrame[]): readonly ThrowVisit[] {
  if (frames.some((frame) => frame.call === call)) return [];
  return functionSources(call.expression).functions.flatMap((fn) => {
    if (!isAnswering(fn) || fn.body === undefined || generator(fn)) return [];
    return [
      { node: fn.body, frames: [...frames, { fn, call, receiver: undefined, rejected: false }] },
    ];
  });
}

/** Propagate a formal throw through actual calls, preserving each source expression. */
function throwArguments(
  value: Expression,
  frames: readonly ThrowFrame[],
  budget: ThrowBudget,
): readonly Expression[] | undefined {
  let values = [value];
  for (const frame of frames.toReversed()) {
    const next: Expression[] = [];
    for (const answer of values) {
      const projected = projectedThrow(answer, frame, budget);
      if (projected === undefined) return undefined;
      if (next.length + projected.length + 1 > LIMIT.candidates) return undefined;
      next.push(answer, ...projected);
    }
    values = next;
  }
  return values;
}

/** Project one throw operand through the corresponding invocation frame. */
function projectedThrow(
  answer: Expression,
  frame: ThrowFrame,
  budget: ThrowBudget,
): Expression[] | undefined {
  const projected =
    frame.call === undefined
      ? []
      : returnedArguments(frame.fn, answer, { call: frame.call, borrowed: false }).flatMap(
          ({ value: actual, path }) =>
            path.length === 0 ? [actual] : receiverSources(actual, path).filter(isExpression),
        );
  const parameter = isAnswering(frame.fn)
    ? frame.fn.parameters.find((p) => !isIdentifier(p.name) || p.name.text !== 'this')
    : undefined;
  const selection = membersOff(answer, []);
  if (
    parameter === undefined ||
    frame.receiver === undefined ||
    !isIdentifier(selection.of) ||
    declaringOf(selection.of)?.variable !== parameter
  )
    return projected;
  return projectedReceiver(
    projected,
    frame,
    { parameter, name: selection.of.text, keys: selection.keys },
    budget,
  );
}

/** Binding defaults and source candidates retain their selected original members. */
function projectedReceiver(
  projected: Expression[],
  frame: ThrowFrame,
  selection: {
    readonly parameter: ParameterDeclaration;
    readonly name: string;
    readonly keys: Keys;
  },
  budget: ThrowBudget,
): Expression[] | undefined {
  const binding = takenApart(selection.parameter.name, selection.name);
  const keys = [...binding.keys, ...selection.keys];
  if (
    !addDefaults(projected, {
      parameter: selection.parameter,
      defaults: binding.defaults,
      keys,
      remaining: selection.keys,
    })
  )
    return undefined;
  if (frame.receiver === undefined) return projected;
  const stopped = possiblePromiseValue(frame.receiver, (source) => {
    const candidates = frame.rejected ? rejectionSources(source, budget) : [source];
    if (candidates === undefined) return true;
    for (const candidate of candidates) {
      const selected =
        keys.length === 0 ? [candidate] : receiverSources(candidate, keys).filter(isExpression);
      if (projected.length + selected.length > LIMIT.candidates) return true;
      projected.push(...selected);
    }
    return false;
  });
  return stopped ? undefined : projected;
}

/** A possibly selected binding default remains a conservative candidate. */
function addDefaults(
  projected: Expression[],
  binding: {
    readonly parameter: ParameterDeclaration;
    readonly defaults: readonly { readonly value: Expression; readonly keys: Keys }[];
    readonly keys: Keys;
    readonly remaining: Keys;
  },
): boolean {
  for (const fallback of binding.defaults) {
    const selectedKeys = [...fallback.keys, ...binding.remaining];
    const values =
      selectedKeys.length === 0
        ? [fallback.value]
        : receiverSources(fallback.value, selectedKeys).filter(isExpression);
    if (projected.length + values.length > LIMIT.candidates) return false;
    projected.push(...values);
  }
  if (binding.parameter.initializer !== undefined) {
    const values =
      binding.keys.length === 0
        ? [binding.parameter.initializer]
        : receiverSources(binding.parameter.initializer, binding.keys).filter(isExpression);
    if (projected.length + values.length > LIMIT.candidates) return false;
    projected.push(...values);
  }
  return true;
}

/** Source-known rejection operands may be passed to a rejection handler. */
function rejectionSources(
  value: Expression,
  budget: ThrowBudget,
): readonly Expression[] | undefined {
  const source = unwrapped(value);
  const reasons = [
    ...eventThenableInputs(source, 1),
    ...(isNewExpression(source) ? eventPromiseExecutorInputs(source, 1) : []),
  ];
  if (isCallExpression(source)) {
    const rejected = nativePrefixArguments(source, REJECT, 1)?.[0];
    if (rejected !== undefined) reasons.push(rejected);
  }
  const thrown = inspectPromiseThrows(source, budget);
  if (thrown === undefined) return undefined;
  return [...reasons, ...thrown];
}

/** Deferred function, class and type bodies do not execute with their enclosing body. */
function deferred(node: Node): boolean {
  return (
    isAnswering(node) || isClassDeclaration(node) || isClassExpression(node) || isTypeNode(node)
  );
}

/** Generator bodies are not entered by a Promise callback or executor. */
function generator(fn: Node): boolean {
  return (
    (isFunctionDeclaration(fn) || isFunctionExpression(fn) || isMethodDeclaration(fn)) &&
    fn.asteriskToken !== undefined
  );
}
