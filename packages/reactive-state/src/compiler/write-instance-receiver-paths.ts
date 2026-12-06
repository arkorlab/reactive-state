import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isHeritageClause,
  isIdentifier,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isSpreadElement,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedFactoryCall } from './framed-factory-calls.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedParameterWrites } from './framed-parameter-writes.ts';
import { constantInitializer } from './framed-sources.ts';
import { framedLocalCallable } from './framed-values.ts';
import { definedExpressions } from './held-class-methods.ts';
import { metadataParameters } from './input-bindings.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { assignedTo } from './write-declarations.ts';
import {
  detachedPassedReceiver,
  detachedReceiver,
  type ReceiverCapture,
} from './write-instance-captures.ts';
import type { InstanceHelper, PossibleHelperReceiver } from './write-instance-helper-inputs.ts';
import { spreadElements } from './write-spread-elements.ts';

type Frame = InstanceHelper | undefined;

/** Resolve the lexical receiver or a helper formal supplied by an enclosing invocation. */
export function receiverPath(
  expression: Expression,
  frame?: InstanceHelper,
  observed?: (receiver: Expression) => boolean,
): readonly (string | undefined)[] | undefined {
  const keys: (string | undefined)[] = [];
  let origin = expression;
  let context = frame;
  for (;;) {
    const part = receiverBase(origin, observed);
    if (part === undefined) return undefined;
    keys.push(...part.keys);
    if (isOwnReceiver(part.base, context, observed)) return keys.toReversed();
    const supplied = isIdentifier(part.base) ? receiverArgument(part.base, context) : undefined;
    if (supplied === undefined) return undefined;
    if (detachedArgument(part, origin, supplied)) return undefined;
    origin = supplied.value;
    context = supplied.caller;
  }
}

function isOwnReceiver(
  receiver: Expression,
  frame: Frame,
  observed: ((receiver: Expression) => boolean) | undefined,
): boolean {
  return receiver.kind === SyntaxKind.ThisKeyword
    ? frame?.foreignThis !== true
    : observed?.(receiver) === true;
}

interface ReceiverBase {
  readonly base: Expression;
  readonly keys: readonly (string | undefined)[];
  readonly captures: readonly ReceiverCapture[];
}

/** Peel one lexical path before crossing into a caller's actual argument. */
function receiverBase(
  origin: Expression,
  observed?: (receiver: Expression) => boolean,
): ReceiverBase | undefined {
  const keys: (string | undefined)[] = [];
  const seen = new Set<Expression>();
  const captures: ReceiverCapture[] = [];
  let value = unwrapped(origin);
  while (value.kind !== SyntaxKind.ThisKeyword && observed?.(value) !== true) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      keys.push(frameMemberName(value));
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) return undefined;
    const initializer = constantInitializer(value);
    if (initializer === undefined) return { base: value, keys, captures };
    captures.push({ initializer, suffix: keys.length });
    value = unwrapped(initializer);
  }
  return captures.length === 0 || attached(origin, value, keys.toReversed(), captures)
    ? { base: value, keys, captures }
    : undefined;
}

function attached(
  origin: Expression,
  receiver: Expression,
  path: readonly (string | undefined)[],
  captures: readonly ReceiverCapture[],
): boolean {
  const scope = receiverScope(origin);
  return scope === receiverScope(receiver) && !detachedReceiver(path, captures, origin, scope);
}

interface ReceiverArgument {
  readonly value: Expression;
  readonly caller: Frame;
  readonly site: Expression;
  readonly parameter: ParameterDeclaration;
}

function detachedArgument(
  { captures, keys }: ReceiverBase,
  origin: Expression,
  { value, site, parameter }: ReceiverArgument,
): boolean {
  if (captures.length === 0 || !isCallExpression(site)) return false;
  const actual = unwrapped(value);
  if (actual.kind !== SyntaxKind.ThisKeyword) return false;
  const ctor = receiverScope(actual);
  return (
    isConstructorDeclaration(ctor) &&
    detachedPassedReceiver(keys.toReversed(), captures, origin, { ctor, call: site, parameter })
  );
}

/** A direct formal is an alias of its actual throughout that invocation until reassigned. */
function receiverArgument(name: Identifier, context: Frame): ReceiverArgument | undefined {
  if (context === undefined) return undefined;
  const declared = frameDeclarationOf(name);
  if (
    declared === undefined ||
    !isParameterDeclaration(declared) ||
    !isIdentifier(declared.name) ||
    declared.dotDotDotToken !== undefined
  )
    return undefined;
  for (let frame: Frame = context; frame !== undefined; frame = frame.caller) {
    if (declared.parent !== frame.fn) continue;
    const position = metadataParameters(frame.fn).indexOf(declared);
    const value =
      frame.possibleReceiver?.position === position
        ? frame.possibleReceiver.value
        : frame.inputs.given[position];
    if (
      value === undefined ||
      (assignedTo(declared, name).length > 0 &&
        isAnswering(frame.fn) &&
        framedParameterWrites(frame.fn, declared, name).definite !== undefined)
    )
      return undefined;
    return { value, caller: frame.caller, site: frame.site, parameter: declared };
  }
  return undefined;
}

/** A plain function's own this differs from the instance. A locally declared arrow can capture it. */
function capturesReceiver(fn: Node, call: CallExpression, frame: Frame): boolean {
  return receiverScope(fn) === receiverScope(call) && frame?.foreignThis !== true;
}

interface PassedCall {
  readonly fn: Node;
  readonly foreignThis: boolean;
  readonly inputs: ConstructorInputs;
  readonly possibleReceivers?: readonly PossibleHelperReceiver[];
}

/** A source helper can capture the receiver lexically or receive it in an argument. */
export function passedInstanceCall(call: CallExpression, frame: Frame): PassedCall | undefined {
  const immediate = isArrowFunction(unwrapped(call.expression));
  const source = framedFactoryCall(
    call,
    (target) => framedLocalCallable(target, frameDeclarationOf),
    frameDeclarationOf,
    true,
  );
  if (source === undefined || source.given === null) return undefined;
  const inputs = writtenInputs(call, source.given);
  const ownThis = isArrowFunction(source.fn)
    ? capturesReceiver(source.fn, call, frame)
    : invokedOnInstance(source.bindings?.[0] ?? call, call, frame);
  const possibleReceivers = suppliedReceivers(source.fn, inputs, frame);
  if (
    !immediate &&
    !ownThis &&
    possibleReceivers.length === 0 &&
    inputs.given.every(
      (actual) => actual === undefined || receiverPath(actual, frame) === undefined,
    )
  )
    return undefined;
  return {
    fn: source.fn,
    foreignThis: !ownThis,
    inputs,
    ...(possibleReceivers.length > 0 && { possibleReceivers }),
  };
}

/** Keep possible receiver paths separate while the ordinary payload positions remain uncertain. */
function suppliedReceivers(
  fn: Answering,
  { site, supplied, unknownFrom }: ConstructorInputs,
  frame: Frame,
): readonly PossibleHelperReceiver[] {
  if (supplied === undefined || unknownFrom === undefined) return [];
  const receivers: PossibleHelperReceiver[] = [];
  for (const [position, parameter] of metadataParameters(fn).entries()) {
    if (
      position < unknownFrom ||
      parameter.dotDotDotToken !== undefined ||
      !isIdentifier(parameter.name)
    )
      continue;
    const candidates = nativeArgumentAt(site, supplied, position);
    const possible = new Set(
      candidates.flatMap((value) => {
        // A native input reader can retain an unread spread carrier; only its elements are receivers.
        const { parent } = value;
        return isSpreadElement(parent) && parent.expression === value
          ? spreadElements(value, false)
          : [value];
      }),
    );
    for (const value of possible)
      if (receiverPath(value, frame) !== undefined) receivers.push({ position, value });
  }
  return receivers;
}

/** A bound receiver belongs to the invocation frame that created the binding. */
function invokedOnInstance(binding: CallExpression, call: CallExpression, frame: Frame): boolean {
  const target = unwrapped(binding.expression);
  if (!isElementAccessExpression(target) && !isPropertyAccessExpression(target)) return false;
  const slot = globalPathOf(target)?.join('.') === 'Reflect.apply' ? 1 : 0;
  const prefix = framedArgumentPrefix(binding, binding.arguments, slot + 1);
  const receiver = prefix.values[slot];
  if (receiver === undefined || (prefix.knownLength ?? prefix.values.length) <= slot) return false;
  const scope = receiverScope(binding);
  let context = frame;
  let site: Expression = call;
  while (receiverScope(site) !== scope) {
    if (context === undefined) return false;
    site = context.site;
    context = context.caller;
  }
  return receiverPath(receiver, context)?.length === 0;
}

/** A computed name and a class's base expression use their definition's enclosing receiver. */
function definitionOwner(node: Node): Node | undefined {
  if (
    isHeritageClause(node) &&
    node.token === SyntaxKind.ExtendsKeyword &&
    (isClassDeclaration(node.parent) || isClassExpression(node.parent))
  )
    return node.parent;
  if (!isComputedPropertyName(node)) return undefined;
  const member = node.parent;
  if (isClassDeclaration(member.parent) || isClassExpression(member.parent)) return member.parent;
  return definedExpressions(member).includes(node.expression) ? member : undefined;
}

function receiverScope(node: Node): Node {
  let scope = node.parent;
  while (!isSourceFile(scope)) {
    const definition = definitionOwner(scope);
    if (definition !== undefined) scope = definition.parent;
    else if (ownsThis(scope)) return scope;
    else scope = scope.parent;
  }
  return scope;
}
