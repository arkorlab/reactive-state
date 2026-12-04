import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isFunctionDeclaration,
  isIdentifier,
  isReturnStatement,
  isSpreadElement,
  SyntaxKind,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { answersOf } from './kept-code.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/** A native invocation's possible destination arguments and opaque applied holders. */
interface PipeBinding {
  readonly source: Expression;
  readonly destinations: readonly Expression[];
  readonly appliedHolders: readonly Expression[];
}

interface PipeInvocation {
  readonly target: Expression;
  readonly index: number;
  readonly applied: boolean;
}

const RECEIVER_AND_DESTINATION = 2;

/** Pipe-only invocation candidates supplement the original generic bound and receiver analyses. */
export function invokedPipeBinding(call: CallExpression): PipeBinding | undefined {
  const invoked = pipeInvocation(call);
  if (invoked === undefined) return undefined;
  const bound = pipeBindings(invoked.target);
  if (bound === undefined) return undefined;
  const { source, bindings } = bound;
  const destinations: Expression[] = [];
  for (const binding of bindings) {
    const prefix = framedArgumentPrefix(binding, binding.arguments, RECEIVER_AND_DESTINATION);
    const destination = prefix.values[1];
    if (destination !== undefined && !prefix.unknown && (prefix.alternatives?.length ?? 0) === 0) {
      destinations.push(destination);
      return { source, destinations, appliedHolders: [] };
    }
    destinations.push(...nativeArgumentAt(binding, binding.arguments, 1));
    if (capturesDestination(binding)) return { source, destinations, appliedHolders: [] };
  }
  const supplied = invocationDestinations(call, invoked);
  return {
    source,
    destinations: [...destinations, ...supplied.destinations],
    appliedHolders: supplied.appliedHolders,
  };
}

/** Written positions still exist after an unread spread, although their exact indices may move. */
function capturesDestination(binding: CallExpression): boolean {
  const pending = binding.arguments.toReversed();
  let minimum = 0;
  for (
    let argument = pending.pop();
    argument !== undefined && minimum < RECEIVER_AND_DESTINATION;
    argument = pending.pop()
  ) {
    if (!isSpreadElement(argument)) {
      minimum += 1;
      continue;
    }
    const array = unwrapped(argument.expression);
    if (isArrayLiteralExpression(array)) {
      pending.push(...array.elements.toReversed());
      continue;
    }
    const prefix = framedArgumentPrefix(binding, [argument], RECEIVER_AND_DESTINATION - minimum);
    minimum += prefix.knownLength ?? prefix.values.length;
  }
  return minimum >= RECEIVER_AND_DESTINATION;
}

/** Rebinding appends arguments after the earlier captures and ignores each new receiver. */
function pipeBindings(
  target: Expression,
): { readonly source: Expression; readonly bindings: readonly CallExpression[] } | undefined {
  let source = nativeCallableSource(target).source;
  if (!isCallExpression(source)) return undefined;
  const bindings = new Set<CallExpression>();
  while (isCallExpression(source)) {
    const binder = unwrapped(source.expression);
    if (
      (!isPropertyAccessExpression(binder) && !isElementAccessExpression(binder)) ||
      frameMemberName(binder) !== 'bind'
    )
      break;
    if (bindings.has(source)) return undefined;
    bindings.add(source);
    source = nativeCallableSource(binder.expression).source;
  }
  return bindings.size === 0 ? undefined : { source, bindings: [...bindings].toReversed() };
}

/** Unbound wrappers keep their native instance target and original invocation argument positions. */
export function wrappedPipeInvocation(call: CallExpression): PipeBinding | undefined {
  const invoked = pipeInvocation(call);
  if (invoked === undefined || invoked.target === unwrapped(call.expression)) return undefined;
  return { source: invoked.target, ...invocationDestinations(call, invoked) };
}

/** Original wrapper positions retain the invoked target without constructing a synthetic call. */
function pipeInvocation(call: CallExpression): PipeInvocation | undefined {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const prefix = framedArgumentPrefix(call, call.arguments, 1);
    const target = prefix.values[0];
    return target === undefined ? undefined : { target, index: 2, applied: true };
  }
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const method = frameMemberName(callee);
    if (method === 'call' || method === 'apply')
      return { target: callee.expression, index: 1, applied: method === 'apply' };
  }
  return { target: callee, index: 0, applied: false };
}

/** Applied tuples select their first value; opaque lists remain holders rather than pipe pairs. */
function invocationDestinations(
  call: CallExpression,
  invoked: PipeInvocation,
): Pick<PipeBinding, 'destinations' | 'appliedHolders'> {
  const selected = nativeArgumentAt(call, call.arguments, invoked.index);
  if (!invoked.applied) return { destinations: selected, appliedHolders: [] };
  const destinations: Expression[] = [];
  const appliedHolders: Expression[] = [];
  const candidates = selected.flatMap((value) => {
    const tuple = closedReturnedTuple(value);
    return tuple === undefined ? [value, ...appliedReturnHolders(value)] : [tuple];
  });
  for (const list of candidates) {
    const given = framedAppliedArguments(call, list);
    if (given === undefined) appliedHolders.push(list);
    else destinations.push(...nativeArgumentAt(call, given, 0));
  }
  return { destinations, appliedHolders };
}

/** A fresh inline tuple of a closed zero-input helper supplies only its actual native argument slots. */
function closedReturnedTuple(list: Expression): Expression | undefined {
  const call = unwrapped(list);
  if (!isCallExpression(call) || call.arguments.length > 0) return undefined;
  const callee = unwrapped(call.expression);
  const fn = isIdentifier(callee) ? declaringOf(callee)?.own : undefined;
  if (
    fn === undefined ||
    !isFunctionDeclaration(fn) ||
    fn.body === undefined ||
    fn.asteriskToken !== undefined ||
    fn.parameters.length > 0 ||
    fn.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true ||
    assignedTo(fn).length > 0
  )
    return undefined;
  const [statement, ...remaining] = fn.body.statements;
  if (
    statement === undefined ||
    remaining.length > 0 ||
    !isReturnStatement(statement) ||
    statement.expression === undefined
  )
    return undefined;
  const tuple = unwrapped(statement.expression);
  if (
    !isArrayLiteralExpression(tuple) ||
    tuple.elements.some((element) => isSpreadElement(element))
  )
    return undefined;
  return tuple;
}

/** Source-known list helpers add their possible returned holders beside the original opaque call. */
function appliedReturnHolders(list: Expression): readonly Expression[] {
  const source = unwrapped(list);
  return isCallExpression(source)
    ? functionNodes(source.expression).flatMap((fn) => answersOf(fn))
    : [];
}
