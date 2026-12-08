import {
  type Expression,
  type Identifier,
  isAwaitExpression,
  isBinaryExpression,
  isComputedPropertyName,
  isBindingElement,
  isObjectBindingPattern,
  isArrayLiteralExpression,
  isOmittedExpression,
  isSpreadElement,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVoidExpression,
  type CallExpression,
  type Node,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import {
  framedQuietData,
  framedQuietInputs,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedObservedNames, framedPropertyNames } from './framed-symbol-keys.ts';
import { readsBinding } from './scope.ts';

/** Original own defaults and fixed actual input containers add possible selected member sources. */
const OBJECTS = new Set(['Object']);
const ARRAYS = new Set(['Array']);
const IS_ARRAY = new Set(['Array.isArray']);
const OBJECT_KEYS = new Set(['Object.keys']);
const PROMISES = new Set(['Promise']);
const RESOLVES = new Set(['Promise.resolve']);
const REJECTS = new Set(['Promise.reject']);
const EVENTS = new Set(['Event']);
const ALL = new Set(['Promise.all']);
const SETTLED = new Set(['Promise.allSettled']);

type ParameterInputs = (name: Identifier) => readonly Expression[];
type AwaitedInputs = (value: Expression) => readonly Expression[];
interface MemberSources {
  readonly seen: ReadonlySet<Expression>;
  readonly parameterInputs?: ParameterInputs | undefined;
  readonly awaitedInputs?: AwaitedInputs | undefined;
}

/** Original finite member selections retain possible Event receivers without a generic parameter environment. */
export function eventMemberAnswers(
  node: Expression,
  parameterInputs?: ParameterInputs,
  awaitedInputs?: AwaitedInputs,
): readonly Expression[] {
  const member = memberPath(node);
  return member === undefined
    ? []
    : selectedAnswers(member.value, member.keys, node, {
        seen: new Set(),
        parameterInputs,
        awaitedInputs,
      });
}

/** A written path keeps its original receiver and primitive constant member names. */
function memberPath(
  node: Expression,
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  let value = unwrapped(node);
  const keys: string[] = [];
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key === undefined) return undefined;
    keys.unshift(key);
    value = unwrapped(value.expression);
  }
  return keys.length === 0 ? undefined : { value, keys };
}

/** Existing literal and holder selections keep complete paths and the original capture point. */
function selectedAnswers(
  value: Expression,
  keys: readonly string[],
  point: Node,
  context: MemberSources,
): readonly Expression[] {
  const root = unwrapped(value);
  if (context.seen.has(root)) return [];
  const following: MemberSources = {
    seen: new Set([...context.seen, root]),
    parameterInputs: context.parameterInputs,
    awaitedInputs: context.awaitedInputs,
  };
  const sources = [...framedSelectedValues(root, keys, point)];
  const inputs = isIdentifier(root) ? (context.parameterInputs?.(root) ?? []) : [];
  for (const input of inputs) sources.push(...framedSelectedValues(input, keys, point));
  return sources.flatMap((selected) => {
    if (selected.keys.length === 0) return [selected.value];
    const unresolved = unwrapped(selected.value);
    if (isAwaitExpression(unresolved)) {
      const batch = unwrapped(unresolved.expression);
      if (isCallExpression(batch)) {
        const values = eventAllSelection(batch, selected.keys);
        if (values !== undefined) {
          return values.keys.length === 0
            ? [values.value]
            : selectedAnswers(values.value, values.keys, point, following);
        }
      }
      return (context.awaitedInputs?.(unresolved.expression) ?? [])
        .filter((answer) => plainContainer(answer, unresolved))
        .flatMap((answer) => selectedAnswers(answer, selected.keys, point, following));
    }
    if (isCallExpression(unresolved)) {
      return eventHelperAnswers(unresolved).flatMap((answer) =>
        selectedAnswers(answer, selected.keys, point, following),
      );
    }
    const member = memberPath(unresolved);
    return member === undefined
      ? []
      : selectedAnswers(member.value, [...member.keys, ...selected.keys], point, following);
  });
}

/** An unresolved native all input may still select a source-written native Event. */
export function possibleEventBatchClock(node: Node): boolean {
  const member = possibleBatchRead(node);
  return member !== undefined && possibleBatchSelection(member.value, member.keys, member.force);
}

/** Member and direct object-binding reads preserve the same selected timestamp path. */
function possibleBatchRead(
  node: Node,
):
  | { readonly value: Expression; readonly keys: readonly string[]; readonly force?: boolean }
  | undefined {
  let receiver: Expression | undefined;
  let names: readonly string[] | undefined;
  if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
    receiver = node.expression;
    names = framedObservedNames(node);
  } else if (isBindingElement(node) && isObjectBindingPattern(node.parent)) {
    const declaration = node.parent.parent;
    if (!isVariableDeclaration(declaration)) return undefined;
    receiver = declaration.initializer;
    names = framedObservedNames(node);
  } else {
    const assignment = possibleBatchAssignment(node);
    if (assignment === undefined) return undefined;
    receiver = assignment.receiver;
    names = assignment.names;
  }
  if (receiver === undefined || (names !== undefined && !names.includes('timeStamp')))
    return undefined;
  const bound = boundBatchRead(receiver);
  if (bound !== undefined) return bound;
  const source = framedQuietSource(receiver);
  const selected = memberPath(receiver) ?? (source === undefined ? undefined : memberPath(source));
  return selected === undefined
    ? undefined
    : { value: selected.value, keys: [...selected.keys, 'timeStamp'] };
}

/** A source-bound settlement value may retain its original Event candidate. */
function boundBatchRead(
  receiver: Expression,
):
  | { readonly value: Expression; readonly keys: readonly string[]; readonly force: boolean }
  | undefined {
  if (!isIdentifier(receiver)) return undefined;
  const selected = frameBindingOf(receiver);
  const binding = selected?.binding;
  if (
    binding === undefined ||
    selected === undefined ||
    selected.keys.length === 0 ||
    !isVariableDeclaration(binding) ||
    binding.initializer === undefined ||
    !isVariableDeclarationList(binding.parent) ||
    !/^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
  )
    return undefined;
  const initial = memberPath(binding.initializer);
  return initial === undefined
    ? undefined
    : { value: initial.value, keys: [...initial.keys, ...selected.keys, 'timeStamp'], force: true };
}

/** Assignment patterns keep the same written key and original right-hand receiver. */
function possibleBatchAssignment(
  node: Node,
): { readonly receiver: Expression; readonly names: readonly string[] | undefined } | undefined {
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
  const name = node.name;
  let names: readonly string[] | undefined = [];
  if (isComputedPropertyName(name)) names = framedPropertyNames(name.expression);
  else if (isIdentifier(name) || isStringLiteral(name)) names = [name.text];
  return { receiver: assignment.right, names };
}

/** Only a fixed index and an original Event candidate can require a conservative refusal. */
function possibleBatchSelection(
  value: Expression,
  keys: readonly string[],
  force = false,
): boolean {
  if (keys.at(-1) !== 'timeStamp') return false;
  const selected = batchPathSource(value, keys);
  if (selected === undefined) return false;
  const { source, path } = selected;
  const awaited = unwrapped(source);
  if (!isAwaitExpression(awaited)) return false;
  const call = unwrapped(awaited.expression);
  if (!isCallExpression(call)) return false;
  const rejected = framedNativeConstructor(call.expression, SETTLED) && path[1] === 'reason';
  const offset = rejected ? 2 : batchValueOffset(call, path);
  if (offset === undefined || path.length !== offset + 1) return false;
  if (!batchHasEvent(call, path[0], rejected)) return false;
  return rejected || force || eventAllSelection(call, path.slice(0, -1)) === undefined;
}

/** An original selected input may be a native Event retained by the batch. */
function batchHasEvent(
  call: CallExpression,
  index: string | undefined,
  rejected: boolean,
): boolean {
  if (index === undefined || !/^(?:0|[1-9]\d*)$/u.test(index)) return false;
  const argument = call.arguments[0];
  const input = argument === undefined ? undefined : framedQuietSource(argument);
  if (input === undefined || !isArrayLiteralExpression(input)) return false;
  if (input.elements.some((element) => isSpreadElement(element) || isOmittedExpression(element)))
    return false;
  const chosen = input.elements[Number(index)];
  if (chosen === undefined) return false;
  const retained = rejected ? rejectedEventValue(chosen) : eventAllValue(chosen);
  const selected = retained === undefined ? undefined : framedQuietSource(retained);
  return (
    selected !== undefined &&
    isNewExpression(selected) &&
    framedNativeConstructor(selected.expression, EVENTS)
  );
}

/** A written native rejection may carry its explicit reason without assimilating it. */
function rejectedEventValue(source: Expression): Expression | undefined {
  const value = unwrapped(source);
  if (!isCallExpression(value) || !framedNativeConstructor(value.expression, REJECTS))
    return undefined;
  const first = value.arguments[0];
  return first === undefined || isSpreadElement(first) ? undefined : first;
}

/** A saved settlement record keeps the original batch path before the later value read. */
function batchPathSource(
  value: Expression,
  keys: readonly string[],
): { readonly source: Expression; readonly path: readonly string[] } | undefined {
  const source = framedQuietSource(value);
  if (source === undefined) return undefined;
  const selected = memberPath(source);
  if (selected === undefined) return { source, path: keys };
  const root = framedQuietSource(selected.value);
  return root === undefined ? undefined : { source: root, path: [...selected.keys, ...keys] };
}

/** An unchanged native all preserves the indexed source of a quiet, written finite input. */
function eventAllSelection(
  call: CallExpression,
  keys: readonly string[],
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  const index = keys[0];
  if (index === undefined || !/^(?:0|[1-9]\d*)$/u.test(index)) return undefined;
  const offset = batchValueOffset(call, keys);
  if (offset === undefined) return undefined;
  const argument = call.arguments[0];
  const input = argument === undefined ? undefined : framedQuietSource(argument);
  if (
    input === undefined ||
    !isArrayLiteralExpression(input) ||
    !unchangedNativeBind(call.expression, call, PROMISES, quietVoidRead) ||
    !unchangedNativeBind(
      input,
      call,
      ARRAYS,
      (name) => quietVoidRead(name) || quietArrayRead(name),
    ) ||
    !unchangedNativeBind(
      input,
      call,
      OBJECTS,
      (name) => quietVoidRead(name) || quietObjectKeysRead(name),
    ) ||
    !unchangedNativeBind(input, call, EVENTS, quietVoidRead) ||
    !framedQuietInputs(call.arguments.slice(1), EVENTS) ||
    input.elements.some((element) => isSpreadElement(element) || isOmittedExpression(element))
  )
    return undefined;
  const elements = input.elements.map((element) => eventAllValue(element));
  if (elements.includes(undefined)) return undefined;
  const value = elements[Number(index)];
  return value === undefined ? undefined : { value, keys: keys.slice(offset) };
}

/** Native allSettled places a fulfilled source under an own value field. */
function batchValueOffset(call: CallExpression, keys: readonly string[]): number | undefined {
  if (framedNativeConstructor(call.expression, ALL)) return 1;
  return framedNativeConstructor(call.expression, SETTLED) && keys[1] === 'value' ? 2 : undefined;
}

/** Native resolve envelopes retain their source value when evaluated with quiet arguments. */
function eventAllValue(source: Expression): Expression | undefined {
  let value = unwrapped(source);
  while (isCallExpression(value) && framedNativeConstructor(value.expression, RESOLVES)) {
    if (!framedQuietInputs(value.arguments.slice(1), EVENTS)) return undefined;
    const input = value.arguments[0];
    if (input === undefined) return undefined;
    value = unwrapped(input);
  }
  const inspected = framedQuietSource(value);
  if (inspected === undefined || (isIdentifier(inspected) && !framedQuietPrimitive(inspected)))
    return undefined;
  if (
    isObjectLiteralExpression(inspected) &&
    inspected.properties.some((property) => {
      if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return true;
      const name = property.name;
      return (
        (!isIdentifier(name) && !isStringLiteral(name)) ||
        name.text === 'then' ||
        name.text === '__proto__'
      );
    })
  )
    return undefined;
  return framedQuietInputs([value], EVENTS) ? value : undefined;
}

/** Reading a constructor only for its discarded value does not expose or modify it. */
function quietVoidRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  return isVoidExpression(parent) && parent.expression === at;
}

/** A plain literal without then or a prototype override cannot assimilate a source-owned thenable. */
function plainContainer(value: Expression, at: Expression): boolean {
  const source = unwrapped(value);
  if (
    (!isObjectLiteralExpression(source) && !isArrayLiteralExpression(source)) ||
    (isArrayLiteralExpression(source) &&
      !unchangedNativeBind(source, at, ARRAYS, quietArrayRead)) ||
    !unchangedNativeBind(source, at, OBJECTS, quietObjectKeysRead) ||
    !unchangedNativeBind(source, at, PROMISES, (name) => quietResolveRead(name, source)) ||
    !framedQuietInputs([source], EVENTS)
  )
    return false;
  if (isArrayLiteralExpression(source))
    return source.elements.every(
      (element) => !isSpreadElement(element) && !isOmittedExpression(element),
    );
  return source.properties.every((property) => {
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return false;
    const name = property.name;
    if (!isIdentifier(name) && !isStringLiteral(name)) return false;
    return name.text !== 'then' && name.text !== '__proto__';
  });
}

/** A prior native resolve of this exact literal is creation, not a Promise method exposure. */
function quietResolveRead(name: Identifier, source: Expression): boolean {
  const { at, parent } = useOf(name);
  if (!isPropertyAccessExpression(parent) || parent.expression !== at) return false;
  if (!framedNativeConstructor(parent, RESOLVES)) return false;
  const call = parent.parent;
  return (
    isCallExpression(call) &&
    call.expression === parent &&
    call.arguments.length === 1 &&
    call.arguments[0] === source
  );
}

/** A proven native Array.isArray on quiet data exposes no mutable array constructor. */
function quietArrayRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isPropertyAccessExpression(parent) || parent.expression !== at) return false;
  if (!framedNativeConstructor(parent, IS_ARRAY)) return false;
  const call = parent.parent;
  if (isVariableDeclaration(call)) return quietArrayAlias(call, parent);
  if (!isCallExpression(call) || call.expression !== parent || call.arguments.length !== 1)
    return false;
  const argument = call.arguments[0];
  return (
    argument !== undefined && framedQuietData(argument) && unchangedNativeBind(parent, call, ARRAYS)
  );
}

/** An unexposed whole constant alias may only invoke the original native with quiet data. */
function quietArrayAlias(declaration: VariableDeclaration, native: Expression): boolean {
  if (
    !isIdentifier(declaration.name) ||
    declaration.initializer !== native ||
    !isVariableDeclarationList(declaration.parent) ||
    !/^const\b/u.test(declaration.parent.getText(declaration.getSourceFile())) ||
    !unchangedNativeBind(native, native, ARRAYS)
  )
    return false;
  const pending: Node[] = [declaration.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      isIdentifier(node) &&
      node !== declaration.name &&
      frameDeclarationOf(node) === declaration &&
      readsBinding(node) &&
      !quietArrayAliasCall(node)
    )
      return false;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** Only a direct one-argument call cannot expose the aliased native function. */
function quietArrayAliasCall(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isCallExpression(parent) || parent.expression !== at || parent.arguments.length !== 1)
    return false;
  const argument = parent.arguments[0];
  return argument !== undefined && framedQuietData(argument);
}

/** A native keys read of fresh quiet data cannot change the object prototype's then member. */
function quietObjectKeysRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isPropertyAccessExpression(parent) || parent.expression !== at) return false;
  if (!framedNativeConstructor(parent, OBJECT_KEYS)) return false;
  const call = parent.parent;
  if (!isCallExpression(call) || call.expression !== parent || call.arguments.length !== 1)
    return false;
  const argument = call.arguments[0];
  return (
    argument !== undefined &&
    isObjectLiteralExpression(unwrapped(argument)) &&
    framedQuietData(argument)
  );
}
