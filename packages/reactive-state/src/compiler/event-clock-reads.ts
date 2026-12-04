import {
  type BinaryExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVoidExpression,
  type NewExpression,
  type Node,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { eventAssignedAnswers } from './event-assigned-receivers.ts';
import { boundReflectedEvent } from './event-bound-reflections.ts';
import { eventGetterReceivers } from './event-getter-receivers.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { eventMemberAnswers } from './event-member-receivers.ts';
import { eventParameterInputs } from './event-parameter-inputs.ts';
import {
  eventBindingInputs,
  eventBoundParameterInputs,
  eventMemberParameterInputs,
} from './event-parameter-selections.ts';
import { eventPromiseExecutorInputs } from './event-promise-executors.ts';
import { eventPromiseRaceInputs } from './event-promise-race-inputs.ts';
import { eventPromiseThenAnswers } from './event-promise-then-answers.ts';
import { eventSubclassConstructor, quietEventSubclassRead } from './event-subclass-clock.ts';
import { eventSuperReceiver } from './event-super-receivers.ts';
import { eventTargetInputs } from './event-target-inputs.ts';
import { eventThisReceiver } from './event-this-receivers.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedBoundErrorArguments } from './framed-bound-errors.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedObservedNames, framedPropertyNames } from './framed-symbol-keys.ts';
import { initializerOf } from './framed.ts';
import { reflectedRead } from './render-intl-reflections.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { staticMemberKey } from './timed-event-bindings.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/**
 * The proofs of an event's `timeStamp` read that follow the value through source helpers, awaited
 * containers, bound and reflected native calls, Event subclasses, and parameter defaults. They run
 * beside the query walk of `timed-events.ts`: a read either one shows is a read of the clock.
 */

/** Native Event constructors keep their identity through whole constant value aliases. */
const EVENTS: ReadonlySet<string> = new Set(['Event']);

/** Native construction APIs retain their fixed target through the existing finite wrappers. */
const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const REFLECTS: ReadonlySet<string> = new Set(['Reflect']);
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);
const PROMISES: ReadonlySet<string> = new Set(['Promise']);

/** The native prototype whose selected timestamp getter reads its explicit Event receiver. */
const EVENT_PROTOTYPES: ReadonlySet<string> = new Set(['Event.prototype']);
const MAX_EVENT_KEY_DEPTH = 2048;

/** Whether `node` reads the creation time of an event, by the proofs that follow it through code. */
export function eventClockRead(node: Node): boolean {
  const read = memberRead(node);
  if (
    read !== undefined &&
    (read.names === undefined || read.names.includes('timeStamp')) &&
    isEvent(unwrapped(read.of), new Set()) &&
    !quietEventSubclassRead(read.of, node)
  )
    return true;
  return (
    reflectedEventClock(node) ||
    eventGetterReceivers(node).some((receiver) => isEvent(unwrapped(receiver), new Set())) ||
    bindingEventClock(node)
  );
}

/**
 * Whether `node` is a member read of a closed local Event subclass built right there, whose own data
 * or literal getter answers instead of the native clock: a proof the query walk of `timed-events.ts`
 * lacks, as it reads every class that extends `Event` as an Event.
 */
export function quietEventSubclassMember(node: Node): boolean {
  return (
    (isPropertyAccessExpression(node) || isElementAccessExpression(node)) &&
    (isElementAccessExpression(node) ? staticMemberKey(node) : node.name.text) === 'timeStamp' &&
    quietEventSubclassRead(node.expression, node)
  );
}

/** A parameter binding reads its original actual container before selecting the written field. */
function bindingEventClock(node: Node): boolean {
  if (!isBindingElement(node) || !isObjectBindingPattern(node.parent)) return false;
  const names = framedObservedNames(node);
  return (
    (names === undefined || names.includes('timeStamp')) &&
    eventBindingInputs(node).some((receiver) => isEvent(unwrapped(receiver), new Set()))
  );
}

/** Native reflected string keys may select the creation timestamp; known symbols cannot. */
function reflectedEventClock(node: Node): boolean {
  const read = reflectedRead(node);
  if (read === undefined) return false;
  if (
    !isEvent(unwrapped(read.target), new Set()) &&
    !eventPrototypeReceiver(read.target, read.receiver)
  )
    return false;
  const names = read.key === undefined ? undefined : framedPropertyNames(read.key);
  return (
    (names === undefined || names.includes('timeStamp')) &&
    !quietEventSubclassRead(read.target, node)
  );
}

/** A native prototype getter reads the actual Event, regardless of the receiver's own data. */
function eventPrototypeReceiver(target: Expression, receiver: Expression | undefined): boolean {
  return (
    receiver !== undefined &&
    framedNativeConstructor(target, EVENT_PROTOTYPES) &&
    isEvent(unwrapped(receiver), new Set())
  );
}

/**
 * What `node` reads a member of, by the member's name: `event.timeStamp`, `event['timeStamp']`,
 * `const { timeStamp } = event`, a direct object assignment pattern, or a parameter's own Event default.
 */
function memberRead(
  node: Node,
): { readonly names: readonly string[] | undefined; readonly of: Expression } | undefined {
  if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
    return { names: eventObservedNames(node), of: node.expression };
  }
  const assigned = assignmentRead(node);
  if (assigned !== undefined) return assigned;
  if (!isBindingElement(node) || !isObjectBindingPattern(node.parent)) {
    return undefined;
  }
  const declaration = node.parent.parent;
  return (isVariableDeclaration(declaration) || isParameterDeclaration(declaration)) &&
    declaration.initializer !== undefined
    ? { names: framedObservedNames(node), of: declaration.initializer }
    : undefined;
}

/** The final operand selects the Event member; earlier operands remain independently observed. */
function eventObservedNames(node: Node): readonly string[] | undefined {
  if (!isElementAccessExpression(node)) return framedObservedNames(node);
  let key = unwrapped(node.argumentExpression);
  for (let depth = 0; depth < MAX_EVENT_KEY_DEPTH; depth += 1) {
    if (!isBinaryExpression(key) || key.operatorToken.kind !== SyntaxKind.CommaToken)
      return framedPropertyNames(key);
    key = unwrapped(key.right);
  }
  return undefined;
}

/** The original source and selected key of a direct object destructuring assignment entry. */
function assignmentRead(
  node: Node,
): { readonly names: readonly string[] | undefined; readonly of: Expression } | undefined {
  if (!isPropertyAssignment(node) && !isShorthandPropertyAssignment(node)) return undefined;
  const pattern = node.parent;
  if (!isObjectLiteralExpression(pattern)) return undefined;
  const assignment = pattern.parent;
  if (
    !isBinaryExpression(assignment) ||
    assignment.operatorToken.kind !== SyntaxKind.EqualsToken ||
    unwrapped(assignment.left) !== pattern
  )
    return undefined;
  return { names: assignmentNames(node.name), of: assignment.right };
}

/** Written assignment keys retain the same finite string and native symbol distinction. */
function assignmentNames(name: Node | undefined): readonly string[] | undefined {
  if (name === undefined) return undefined;
  if (isComputedPropertyName(name)) return framedPropertyNames(name.expression);
  return isIdentifier(name) || isStringLiteral(name) ? [name.text] : [];
}

/**
 * Whether `node` is an event the code makes directly or through native reflection, through constructor aliases too,
 * or what a variable around it is declared of (`initializerOf`), in turn.
 */
function isEvent(original: Expression, seen: Set<Expression>): boolean {
  const node = original;
  if (isAwaitExpression(node)) {
    if (seen.has(node)) return false;
    seen.add(node);
    return awaitedEventInputs(node.expression).some((value) => isEvent(value, seen));
  }
  if (seen.has(node)) return false;
  seen.add(node);
  if (node.kind === SyntaxKind.SuperKeyword) return eventSuperReceiver(node);
  if (node.kind === SyntaxKind.ThisKeyword) return eventThisReceiver(node);
  if (isNewExpression(node)) return constructedEvent(node, seen);
  if (isCallExpression(node)) return calledEvent(node, seen);
  if (isConditionalExpression(node)) {
    return isEvent(unwrapped(node.whenTrue), seen) || isEvent(unwrapped(node.whenFalse), seen);
  }
  if (isBinaryExpression(node)) {
    return eventValueOperands(node).some((value) => isEvent(unwrapped(value), seen));
  }
  if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
    return eventMemberAnswers(node, eventMemberInputs, awaitedEventInputs).some((answer) =>
      isEvent(unwrapped(answer), seen),
    );
  }
  if (!isIdentifier(node)) {
    return false;
  }
  return identifierEvent(node, seen);
}

/** Awaited alternatives keep original nodes and their own cycle guard before the Event predicate. */
function awaitedEventInputs(expression: Expression): readonly Expression[] {
  const values: Expression[] = [];
  const pending = [unwrapped(expression)];
  const followed = new Set<Expression>();
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (followed.has(value)) continue;
    followed.add(value);
    const inputs = awaitedEventSources(value);
    if (inputs.length === 0) {
      values.push(value);
      continue;
    }
    for (const input of inputs.toReversed()) pending.push(unwrapped(input));
  }
  return values;
}

/** Only an awaited root follows original aliases, exact member paths and synchronous helper answers. */
function awaitedEventSources(value: Expression): readonly Expression[] {
  if (isNewExpression(value)) return eventPromiseExecutorInputs(value);
  if (isCallExpression(value)) {
    const input = awaitedResolveInput(value);
    return input === undefined
      ? [
          ...eventPromiseRaceInputs(value),
          ...eventPromiseThenAnswers(value),
          ...eventHelperAnswers(value, true),
        ]
      : [input];
  }
  if (isIdentifier(value)) {
    const declared = initializerOf(value) ?? eventParameterDefault(value);
    return [
      ...(declared === undefined ? [] : [declared]),
      ...eventAssignedAnswers(value),
      ...eventParameterInputs(value),
      ...eventBoundParameterInputs(value),
    ];
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value))
    return eventMemberAnswers(value, eventMemberInputs, awaitedEventInputs);
  if (isConditionalExpression(value)) return [value.whenTrue, value.whenFalse];
  return isBinaryExpression(value) ? eventValueOperands(value) : [];
}

/** Whole native Promise constructor aliases retain the same finite first resolve argument. */
function awaitedResolveInput(call: CallExpression): Expression | undefined {
  const input = nativePrefixArguments(call, RESOLVES, 1)?.[0];
  if (input !== undefined) return input;
  const method = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) ||
    frameMemberName(method) !== 'resolve' ||
    !framedNativeConstructor(method.expression, PROMISES)
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[0];
}

/** Existing initializers and defaults retain priority beside positive original assignment sources. */
function identifierEvent(node: Identifier, seen: Set<Expression>): boolean {
  const declared = initializerOf(node) ?? eventParameterDefault(node);
  return (
    (declared !== undefined && isEvent(unwrapped(declared), seen)) ||
    eventAssignedAnswers(node).some((answer) => isEvent(unwrapped(answer), seen)) ||
    eventParameterInputs(node).some((answer) => isEvent(unwrapped(answer), seen)) ||
    eventBoundParameterInputs(node).some((answer) => isEvent(unwrapped(answer), seen))
  );
}

/** Original call proofs retain their reflected target, native input and source-answer order. */
function calledEvent(node: CallExpression, seen: Set<Expression>): boolean {
  const target = nativePairArguments(node, CONSTRUCTS)?.[0];
  return (
    (target !== undefined &&
      (framedNativeConstructor(target, EVENTS) || eventSubclassConstructor(target))) ||
    boundReflectedEvent(node, seen, boundEventObservation) ||
    eventTargetInputs(node).some((input) => isEvent(unwrapped(input), seen)) ||
    eventHelperAnswers(node).some((answer) => isEvent(unwrapped(answer), seen))
  );
}

/** Original construction proofs keep their short-circuit order and the same active seen set. */
function constructedEvent(node: NewExpression, seen: Set<Expression>): boolean {
  return (
    framedNativeConstructor(node.expression, EVENTS) ||
    boundEvent(node, seen) ||
    eventSubclassConstructor(node.expression) ||
    eventTargetInputs(node).some((input) => isEvent(unwrapped(input), seen))
  );
}

/** One native bound Event constructor retains its clock identity through quiet construction. */
function boundEvent(node: NewExpression, seen: ReadonlySet<Expression>): boolean {
  const observer = seen.values().next().value;
  if (observer === undefined || !boundEventObservation(node, observer)) return false;
  const bound = framedBoundErrorArguments(node, EVENTS);
  return (
    bound !== undefined &&
    framedQuietInputs([...bound.bound.arguments, ...(node.arguments ?? [])], EVENTS) &&
    unchangedNativeBind(bound.target, node, EVENTS) &&
    unchangedNativeBind(bound.target, observer, EVENTS)
  );
}

/** An immediate member read evaluates no application code between construction and observation. */
function immediateEventRead(node: Expression): boolean {
  const { at, parent } = useOf(node);
  if (isPropertyAccessExpression(parent)) return parent.expression === at;
  if (isElementAccessExpression(parent))
    return parent.expression === at && framedQuietPrimitive(parent.argumentExpression);
  if (
    isVariableDeclaration(parent) &&
    parent.initializer !== undefined &&
    unwrapped(parent.initializer) === node
  )
    return quietTimestampBinding(parent);
  if (!isCallExpression(parent) || parent.arguments.length !== 2) return false;
  const target = parent.arguments[0];
  if (target === undefined || unwrapped(target) !== node) return false;
  const reflected = reflectedRead(parent);
  return (
    reflected !== undefined &&
    unwrapped(reflected.target) === node &&
    framedQuietInputs(parent.arguments.slice(1), EVENTS) &&
    unchangedNativeBind(parent.expression, parent, REFLECTS)
  );
}

/** A single plain timestamp binding runs no key or default work before the read. */
function quietTimestampBinding(declaration: VariableDeclaration): boolean {
  if (!isObjectBindingPattern(declaration.name) || declaration.name.elements.length !== 1)
    return false;
  const [element] = declaration.name.elements;
  if (
    element === undefined ||
    !isBindingElement(element) ||
    element.dotDotDotToken !== undefined ||
    element.initializer !== undefined
  )
    return false;
  const name = element.propertyName ?? element.name;
  return name !== undefined && isIdentifier(name) && name.text === 'timeStamp';
}

/** A local whole const alias keeps only its single direct timestamp observation. */
function boundEventObservation(node: Expression, observer: Expression): boolean {
  if (!immediateEventRead(observer)) return false;
  if (observer === node) return true;
  if (!isIdentifier(observer) || observer.getSourceFile() !== node.getSourceFile()) return false;
  const declared = frameDeclarationOf(observer);
  if (
    declared === undefined ||
    !isVariableDeclaration(declared) ||
    !isIdentifier(declared.name) ||
    !isVariableDeclarationList(declared.parent) ||
    !/^const\b/u.test(declared.parent.getText(declared.getSourceFile())) ||
    declared.initializer === undefined ||
    unwrapped(declared.initializer) !== node
  )
    return false;
  const pending: Node[] = [node.getSourceFile()];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (isTypeNode(value)) continue;
    if (
      value !== observer &&
      value !== declared.name &&
      isIdentifier(value) &&
      readsBinding(value) &&
      frameDeclarationOf(value) === declared &&
      !quietEventTypeRead(value)
    )
      return false;
    value.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** A discarded native Event type observation exposes no event identity to application code. */
function quietEventTypeRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (
    !isPropertyAccessExpression(parent) ||
    parent.expression !== at ||
    parent.name.text !== 'type'
  )
    return false;
  const { parent: context } = useOf(parent);
  return isVoidExpression(context);
}

/** Own defaults keep priority beside possible original selected-parameter input containers. */
function eventMemberInputs(name: Identifier): readonly Expression[] {
  const initial = eventParameterDefault(name);
  return [...(initial === undefined ? [] : [initial]), ...eventMemberParameterInputs(name)];
}

/** An own source default is a possible Event input, never proof of the value an actual caller supplies. */
function eventParameterDefault(name: Identifier): Expression | undefined {
  const declaration = frameDeclarationOf(name);
  if (declaration === undefined || !isParameterDeclaration(declaration)) return undefined;
  if (isIdentifier(declaration.name)) return declaration.initializer;
  const bound = bindingIdentifiers(declaration.name).find((each) => each.text === name.text);
  return bound !== undefined && isBindingElement(bound.parent)
    ? bound.parent.initializer
    : undefined;
}

/** An Event object is truthy, so a logical-and expression can return an Event only on its right. */
function eventValueOperands(node: BinaryExpression): readonly Expression[] {
  const operator = node.operatorToken.kind;
  if (operator === SyntaxKind.EqualsToken || operator === SyntaxKind.CommaToken)
    return [node.right];
  if (operator === SyntaxKind.AmpersandAmpersandToken) return [node.right];
  return operator === SyntaxKind.BarBarToken || operator === SyntaxKind.QuestionQuestionToken
    ? [node.left, node.right]
    : [];
}
