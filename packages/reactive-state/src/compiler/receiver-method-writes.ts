import {
  type Expression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isPrivateIdentifier,
  isMethodDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { ownCallerBefore } from './cross-calls.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedLiteralObject } from './framed-literal-data.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import type { HeldMethods } from './held-methods.ts';
import { methodBodies } from './method-bodies.ts';
import { calleeOf, isInvocation, type Invocation } from './method-invocations.ts';
import { hasUnknownMethods, unknownMethod } from './method-uncertainty.ts';
import type { MethodWalk } from './method-walk.ts';
import {
  projectReceiver,
  type ReceiverMethodCall,
  type ReceiverProjection,
  receiverMethodCalls,
} from './receiver-method-calls.ts';
import { superMethodsOf } from './super-methods.ts';
import { receiverOf } from './this-aliases.ts';
import type { StreamReceiver } from './written-streams.ts';

/** One receiver-method walk, optionally retaining every concrete receiver write. */
export interface ThisWriting {
  readonly seen: Set<string>;
  readonly walked?: MethodWalk;
  readonly receiver?: HeldMethods;
  readonly call: Invocation | undefined;
  readonly projection?: ReceiverProjection;
  readonly invokedOn?: StreamReceiver;
  readonly includeAwaited?: true;
  readonly onWrite?: (target: Node, operation: Node, projection?: ReceiverProjection) => void;
}

interface MethodWalking {
  readonly writesThis: (
    methods: HeldMethods,
    name: string,
    writtenBy: (node: Node) => Node | undefined,
    context: ThisWriting,
  ) => boolean;
  readonly methodWritesThis: (
    methods: HeldMethods,
    method: Node,
    writtenBy: (node: Node) => Node | undefined,
    context: ThisWriting,
  ) => boolean;
  readonly methodKey: (method: Node) => string;
  readonly thisCalled: (callee: Node) => string | null | undefined;
}

interface NestedReading {
  readonly context: ThisWriting;
  readonly walking: MethodWalking;
}

/** Foreign sibling dispatch keeps its receiver without borrowing the original receiver's bodies. */
export function nestedMethodWrites(
  methods: HeldMethods,
  call: Invocation,
  writtenBy: (node: Node) => Node | undefined,
  reading: NestedReading,
): boolean {
  const callee = unwrapped(calleeOf(call));
  const direct = reading.walking.thisCalled(callee);
  let changed =
    direct !== undefined && dispatchWrites(methods, { call, callee, direct }, writtenBy, reading);
  if (isCallExpression(call)) {
    for (const borrowed of receiverMethodCalls(call)) {
      changed = borrowedMethodWrites(methods, borrowed, writtenBy, reading) || changed;
    }
  }
  return changed;
}

/** One dispatch on the receiver itself: the selector its callee names, null where it is unknown. */
interface Dispatch {
  readonly call: Invocation;
  readonly callee: Node;
  readonly direct: string | null;
}

/** The methods one dispatch on the receiver itself may run, super lookups and selectors included. */
function dispatchWrites(
  methods: HeldMethods,
  dispatch: Dispatch,
  writtenBy: (node: Node) => Node | undefined,
  reading: NestedReading,
): boolean {
  const { context, walking } = reading;
  const { call, callee, direct } = dispatch;
  const run = { ...context, receiver: methods, call };
  if (direct === null && selectsPublicMethod(methods, callee, context)) {
    return publicNames(methods).some((name) => walking.writesThis(methods, name, writtenBy, run));
  }
  if (
    direct === null ||
    (context.projection?.foreign === true && !privateMethod(methods, callee, direct))
  ) {
    if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
    context.onWrite?.(callee.expression, call, context.projection);
    return true;
  }
  const lookups = superMethodsOf(methods, callee) ?? [methods];
  let changed = false;
  for (const lookup of lookups) {
    changed = walking.writesThis(lookup, direct, writtenBy, run) || changed;
  }
  return changed;
}

/** A branded private method keeps the same implementation when the receiver is a peer instance. */
function privateMethod(methods: HeldMethods, callee: Node, name: string): boolean {
  if (!isPropertyAccessExpression(callee) || !isPrivateIdentifier(callee.name)) return false;
  const entry = methods.get(name);
  if (entry === undefined) return false;
  const bodies = methodBodies(entry);
  return bodies.length > 0 && bodies.every(isMethodDeclaration);
}

/**
 * Whether a selector not known on the receiver itself can only be one of the public methods it holds:
 * all of them read, with no spread or accessor leaving one unresolved, where no walk records the
 * writes it finds. A `super` selector reads the base, whose methods are the receiver's no more.
 */
function selectsPublicMethod(methods: HeldMethods, callee: Node, context: ThisWriting): boolean {
  return (
    context.onWrite === undefined &&
    context.projection?.foreign !== true &&
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    callee.expression.kind !== SyntaxKind.SuperKeyword &&
    !hasUnknownMethods(methods)
  );
}

/** The public method names of a receiver, among which no `#private` name can be selected. */
function publicNames(methods: HeldMethods): readonly string[] {
  return [...methods.keys()].filter((name) => !name.startsWith('#'));
}

/** A selected source body executes on the native wrapper's receiver, except lexical arrows. */
function borrowedMethodWrites(
  methods: HeldMethods,
  borrowed: ReceiverMethodCall,
  writtenBy: (node: Node) => Node | undefined,
  reading: NestedReading,
): boolean {
  const { context } = reading;
  const projection = projectReceiver(borrowed, context.projection);
  if (
    context.call === borrowed.call &&
    context.projection?.receiver === projection.receiver &&
    projection.keys.length === 0 &&
    scratchReceiver(projection.receiver, borrowed.call)
  )
    return false;
  if (borrowed.method === undefined) {
    context.onWrite?.(borrowed.sourceReceiver, borrowed.call, context.projection);
  }
  if (
    borrowed.method === undefined ||
    context.projection?.foreign === true ||
    unknownMethod(methods, borrowed.method)
  ) {
    context.onWrite?.(borrowed.sourceReceiver, borrowed.call, projection);
    return true;
  }
  const method = methods.get(borrowed.method);
  if (method === undefined) return false;
  const candidates = methodBodies(method);
  let changed = false;
  for (const candidate of candidates) {
    changed =
      borrowedCandidateWrites(methods, candidate, writtenBy, { ...reading, borrowed }) || changed;
  }
  return changed;
}

/** The actual receiver and cycle state of one known native-wrapped source method. */
function borrowedCandidateWrites(
  methods: HeldMethods,
  candidate: Node,
  writtenBy: (node: Node) => Node | undefined,
  reading: NestedReading & { readonly borrowed: ReceiverMethodCall },
): boolean {
  const { context, walking, borrowed } = reading;
  if (ownCallerBefore(candidate, borrowed.caller)) return false;
  const selected = isArrowFunction(candidate)
    ? context.projection
    : projectReceiver(borrowed, context.projection);
  const scratch = selected?.keys.length === 0 && scratchReceiver(selected.receiver, borrowed.call);
  if (!scratch && context.seen.has(walking.methodKey(candidate))) {
    if (selected?.foreign !== true) return false;
    context.onWrite?.(borrowed.sourceReceiver, borrowed.call, selected);
    return true;
  }
  const unknownReceiver = borrowed.keys.includes(undefined) && !isArrowFunction(candidate);
  if (unknownReceiver) {
    context.onWrite?.(borrowed.sourceReceiver, borrowed.call, context.projection);
  }
  let retained = unknownReceiver;
  const changed = walking.methodWritesThis(methods, candidate, writtenBy, {
    ...context,
    call: borrowed.call,
    ...(selected !== undefined && { projection: selected }),
    ...(scratch && {
      onWrite(target: Node, operation: Node, projection?: ReceiverProjection): void {
        context.onWrite?.(target, operation, projection);
        const localSlot =
          projection?.receiver === selected.receiver &&
          projection?.keys.length === 0 &&
          localScratchWrite(target, operation);
        if (!localSlot) retained = true;
      },
    }),
  });
  return scratch ? retained : changed || unknownReceiver;
}

/** An immediate slot write or a native plain-data copy changes only the scratch object itself. */
function localScratchWrite(target: Node, operation: Node): boolean {
  if (!isInvocation(operation))
    return (
      (isPropertyAccessExpression(target) || isElementAccessExpression(target)) &&
      receiverOf(target.expression, true)
    );
  return (
    isCallExpression(operation) &&
    globalPathOf(unwrapped(operation.expression))?.join('.') === 'Object.assign' &&
    operation.arguments[0]?.pos === target.pos &&
    receiverOf(target, true) &&
    operation.arguments.slice(1).every((source) => framedLiteralObject(source))
  );
}

/** Only an unexposed plain scratch object created afresh in this invocation owns these writes. */
function scratchReceiver(value: Expression | undefined, call: Node): boolean {
  if (value === undefined) return false;
  const source = framedQuietSource(value, true);
  return (
    source !== undefined &&
    executionOwner(source) === executionOwner(call) &&
    framedLiteralObject(source)
  );
}
