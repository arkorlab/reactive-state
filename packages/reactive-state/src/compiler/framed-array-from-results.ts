import {
  type ArrowFunction,
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBlock,
  isCallExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isReturnStatement,
  isSetAccessorDeclaration,
  isSourceFile,
  isSpreadElement,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { answersLater, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import {
  copiedCharacter,
  copiedOwnField,
  literalMapperText,
  spreadMapperPrefix,
} from './framed-array-from-prefix.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedNativeErrorInput } from './framed-native-error-inputs.ts';
import {
  framedQuietData,
  framedQuietInputs,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
import { framedOriginCoowned } from './framed-origin-ownership.ts';
import { framedNativeErrorCreation } from './framed-receivers.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedQuietTextPrefix, quietJsonParse } from './framed-text-prefix.ts';
import { type Expansion, expandsList, startExpansion } from './framed-tuple-entries.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { STANDARD_ERRORS } from './local-type-utility-readings.ts';
import { isTypeOnly } from './scope.ts';

/** Closed native Array.from mappers run for every finite source position, including holes. */

const FROM = new Set(['Array.from']);
const PROMISE_RESOLVE = new Set(['Promise.resolve']);
const PROMISE = new Set(['Promise']);
const ERRORS = new Set([...STANDARD_ERRORS, 'AggregateError', 'DOMException']);
const NATIVES = new Set(FROM);
for (const name of ERRORS) NATIVES.add(name);
type Mapper = ArrowFunction | FunctionExpression | FunctionDeclaration;

interface Selection {
  readonly call: CallExpression;
  readonly index: number;
  readonly keys: readonly string[];
}

/** Only a finite native source and a necessarily invoked quiet mapper establish a selected result. */
export function framedArrayFromResult(
  node: Expression,
  keys: readonly string[],
  error: (value: Expression, path: readonly string[]) => boolean,
  point: Node = node,
): boolean {
  return arrayFromResult(node, keys, error, point);
}

/** Finite quiet mapper results retain their actual returned expression for write origins. */
export function framedArrayFromHeld(
  call: CallExpression,
  index: number | undefined,
  held?: (value: Expression, keys: readonly string[], requiresAwait: boolean) => void,
  keys: readonly string[] = [],
): boolean {
  const args = framedArgumentPrefix(call);
  const source = args.values[0];
  const literal = source === undefined ? undefined : framedQuietSource(source);
  if (literal === undefined || !isArrayLiteralExpression(literal)) return false;
  const elements = framedAppliedArguments(call, literal);
  if (elements === undefined) return false;
  const indices = index === undefined ? elements.map((_value, at) => at) : [index];
  let found = false;
  const remember = (
    value: Expression,
    remaining: readonly string[],
    requiresAwait = false,
  ): boolean => {
    held?.(value, remaining, requiresAwait);
    found = true;
    return false;
  };
  for (const at of indices) arrayFromResult(call, [String(at), ...keys], remember);
  return found;
}

function arrayFromResult(
  node: Expression,
  keys: readonly string[],
  error: (value: Expression, path: readonly string[], requiresAwait?: boolean) => boolean,
  point?: Node,
): boolean {
  const original = point !== undefined;
  const selected = selectionOf(node, keys);
  if (selected === undefined) return false;
  const { call } = selected;
  const args = framedArgumentPrefix(call);
  const source = args.values[0];
  const callback = args.values[1];
  if (
    source === undefined ||
    callback === undefined ||
    args.unknown ||
    args.alternatives !== undefined
  )
    return false;
  const fn = mapperOf(callback);
  const returned = mapperReturn(fn);
  if (fn === undefined || returned === undefined) return false;
  const literal = framedQuietSource(source, false);
  if (literal === undefined || !isArrayLiteralExpression(literal)) return false;
  const values = framedAppliedArguments(call, literal);
  if (values === undefined) return false;
  const slots = mappedSlots(values, selected.index);
  const identity = inputReturn(fn, returned);
  if (identity && point !== undefined && slots.some((value) => isSpreadElement(value))) {
    return spreadSlotError(values, selected, error, point);
  }
  if (!quietCall(call, callback, !original)) return false;
  if (original && !originalPrefixQuiet(node, call)) return false;
  const promise = !original && promisedInput(fn, returned, call);
  const read: SlotRead = {
    original,
    fn,
    returned,
    call,
    node,
    selected,
    error,
    promise,
    given: promise || identity,
  };
  return slots.some((value) => slotError(value, read));
}

/** A finite spread supplies the selected element itself; only a still-unknown position may supply anything. */
function spreadSlotError(
  values: readonly Expression[],
  selected: Selection,
  error: (value: Expression, path: readonly string[]) => boolean,
  point: Node,
): boolean {
  if (!spreadMapperPrefix(selected.call, point, NATIVES)) return false;
  const state = startExpansion();
  const pending = values.toReversed();
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (!isSpreadElement(item)) {
      if (state.placed.length === selected.index) {
        const sources = copiedOwnField(item) ?? [item];
        return sources.some((source) => selectedSlotError(source, selected, error, point));
      }
      state.placed.push(item);
      continue;
    }
    const text = literalMapperText(item.expression);
    if (text !== undefined) {
      if (copiedCharacter(text, selected.index, state.placed, item.expression)) return false;
      continue;
    }
    const nested = copiedList(item.expression, selected.index, state);
    if (nested === undefined) return true;
    pending.push(...nested.toReversed());
  }
  return false;
}

/** Entries of a known list while the expansion can still identify the requested slot. */
function copiedList(
  input: Expression,
  index: number,
  state: Expansion,
): readonly Expression[] | undefined {
  const source = framedQuietSource(input, false);
  if (source === undefined || !isArrayLiteralExpression(source)) return undefined;
  return expandsList(state, index + 1, source) && !state.open ? source.elements : undefined;
}

/** A copied reference selects its current member, while a native Error keeps its own message. */
function selectedSlotError(
  item: Expression,
  selected: Selection,
  error: (value: Expression, path: readonly string[]) => boolean,
  point: Node,
): boolean {
  if (literalMapperText(item) !== undefined) return false;
  if (
    framedSelectedValues(item, selected.keys, point).some((entry) => error(entry.value, entry.keys))
  )
    return true;
  const value = framedQuietSource(item);
  if (
    value !== undefined &&
    (isObjectLiteralExpression(value) ||
      isArrayLiteralExpression(value) ||
      (isCallExpression(value) && quietJsonParse(value)))
  )
    return false;
  return !originalError(item, selected.call) && !framedQuietData(item);
}

interface SlotRead {
  readonly original: boolean;
  readonly fn: Mapper;
  readonly returned: Expression;
  readonly call: CallExpression;
  readonly node: Expression;
  readonly selected: Selection;
  readonly error: (value: Expression, path: readonly string[], requiresAwait?: boolean) => boolean;
  readonly promise: boolean;
  readonly given: boolean;
}

/**
 * The mapper's result for one written element the mapped slot may come from. An original identity
 * mapper handles spread positions separately so it can inspect the selected element and key path.
 */
function slotError(value: Expression, read: SlotRead): boolean {
  const { original, fn, returned, call, node, selected, error, promise, given } = read;
  const result = given ? value : returned;
  projectedInputs({
    original,
    fn,
    result,
    returned,
    input: value,
    keys: selected.keys,
    call,
    error,
  });
  return (
    !isOmittedExpression(unwrapped(result)) &&
    sparseConstructionQuiet(value, call, node) &&
    (!original || originalError(result, node)) &&
    error(result, selected.keys, promise)
  );
}

/** A native resolve of the mapper input preserves it only after its result is awaited. */
function promisedInput(fn: Mapper, returned: Expression, call: CallExpression): boolean {
  const value = unwrapped(returned);
  if (!isCallExpression(value) || value.arguments.length !== 1) return false;
  const input = value.arguments[0];
  return (
    input !== undefined &&
    !isSpreadElement(input) &&
    inputReturn(fn, input) &&
    framedNativeConstructor(value.expression, PROMISE_RESOLVE) &&
    unchangedNativeBind(value.expression, call, PROMISE)
  );
}

/** Selected literal members can return the mapper input at their original source path. */
function projectedInputs(input: {
  readonly original: boolean;
  readonly fn: Mapper;
  readonly result: Expression;
  readonly returned: Expression;
  readonly input: Expression;
  readonly keys: readonly string[];
  readonly call: CallExpression;
  readonly error: (value: Expression, path: readonly string[]) => boolean;
}): void {
  const { original, result, returned, keys, call, fn, error } = input;
  if (original || result !== returned) return;
  for (const selected of framedSelectedValues(returned, keys, call))
    if (inputReturn(fn, selected.value)) error(input.input, selected.keys);
}

/** The original reader proves the shared execution prefixes once, before trying any slot. */
function originalPrefixQuiet(node: Expression, call: CallExpression): boolean {
  return (
    framedQuietTextPrefix(call, NATIVES) &&
    framedQuietTextPrefix(node, NATIVES, (prior) => prior === call)
  );
}

/** Each element list's position of its first spread (`-1` for none), read once for all its slots. */
const FIRST_SPREADS = new WeakMap<readonly Expression[], number>();

function firstSpread(values: readonly Expression[]): number {
  const known = FIRST_SPREADS.get(values);
  if (known !== undefined) return known;
  const spread = values.findIndex((each) => isSpreadElement(each));
  FIRST_SPREADS.set(values, spread);
  return spread;
}

/**
 * The written element at a known position or the candidates from the first spread onward.
 * Original identity mappers can further narrow these candidates by expanding a finite prefix.
 */
function mappedSlots(values: readonly Expression[], index: number): readonly Expression[] {
  const spread = firstSpread(values);
  if (spread === -1 || index < spread) {
    const value = values[index];
    return value === undefined ? [] : [value];
  }
  return values.slice(spread);
}

/** The added sparse mapper proof cannot pass a construction of native nonconstructible Array.from. */
function sparseConstructionQuiet(
  value: Expression,
  call: CallExpression,
  consumer: Expression,
): boolean {
  return (
    !isOmittedExpression(unwrapped(value)) ||
    (constructionPrefixQuiet(call) && constructionPrefixQuiet(consumer))
  );
}

/** Source-written prior work and complete original arguments exclude deferred callable bodies. */
function constructionPrefixQuiet(consumer: Expression): boolean {
  const owner = constructionOwner(consumer);
  const pending: Node[] = [owner];
  const seen = new Set<Node>();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (seen.has(node) || node.pos >= consumer.end || isTypeOnly(node)) continue;
    seen.add(node);
    if (isNewExpression(node) && framedNativeConstructor(node.expression, FROM)) return false;
    pending.push(...constructionInputs(node, owner));
  }
  return true;
}

/** Deferred callable bodies contribute only their immediately evaluated computed name. */
function constructionInputs(node: Node, owner: Node): readonly Node[] {
  if (
    node !== owner &&
    (isAnswering(node) || isConstructorDeclaration(node) || isSetAccessorDeclaration(node))
  ) {
    const name = 'name' in node ? node.name : undefined;
    return name !== undefined && isComputedPropertyName(name) ? [name] : [];
  }
  const following: Node[] = [];
  if (isIdentifier(node)) {
    const source = framedQuietSource(node);
    if (source !== undefined && source !== node) following.push(source);
  }
  node.forEachChild((child) => {
    following.push(child);
  });
  return following;
}

/** The enclosing evaluated body keeps computed callable names in their outer source owner. */
function constructionOwner(consumer: Expression): Node {
  for (
    let parent = consumer.parent, within: Node = consumer;
    ;
    within = parent, parent = parent.parent
  ) {
    if (isSourceFile(parent)) return parent;
    if (
      !isAnswering(parent) &&
      !isConstructorDeclaration(parent) &&
      !isSetAccessorDeclaration(parent)
    )
      continue;
    const regions: readonly (Node | undefined)[] = [parent.body, ...parametersOf(parent)];
    if (regions.includes(within)) return parent;
  }
}

/** A source callback parameter has an actual declaration before it can denote the selected input. */
function inputReturn(fn: Mapper, returned: Expression): boolean {
  const first = parametersOf(fn)[0];
  const value = unwrapped(returned);
  return first !== undefined && isIdentifier(value) && frameDeclarationOf(value) === first;
}

/** Literal selectors retain their original order; effects inside a selector keep their opacity. */
function selectionOf(node: Expression, keys: readonly string[]): Selection | undefined {
  let value = unwrapped(node);
  const path = [...keys];
  const seen = new Set<Expression>();
  for (;;) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const key = quietMemberName(value);
      if (key === undefined) return undefined;
      path.unshift(key);
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) break;
    const original = framedQuietSource(value);
    if (original === undefined || original === value) return undefined;
    value = unwrapped(original);
  }
  return nativeSelection(value, path);
}

/** A literal member name has no intervening selector conversion or application call. */
function quietMemberName(value: Expression): string | undefined {
  return isElementAccessExpression(value) && !framedQuietPrimitive(value.argumentExpression)
    ? undefined
    : frameMemberName(value);
}

/** Only a finite numeric slot on a written native Array.from result adds a selected Error. */
function nativeSelection(value: Expression, path: readonly string[]): Selection | undefined {
  const [key, ...keys] = path;
  return key !== undefined &&
    /^(?:0|[1-9]\d*)$/u.test(key) &&
    isCallExpression(value) &&
    framedNativeConstructor(value.expression, FROM)
    ? { call: value, index: Number(key), keys }
    : undefined;
}

/** The callback identity is immutable; unknown or reassigned local implementations remain opaque. */
function mapperOf(expression: Expression): Mapper | undefined {
  let value: Node = unwrapped(expression);
  const seen = new Set<Node>();
  for (;;) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    if (isArrowFunction(value) || isFunctionExpression(value) || isFunctionDeclaration(value))
      return value;
    if (!isIdentifier(value) || framedAssignedValues(value).length > 0) return undefined;
    const declared = frameDeclarationOf(value);
    if (declared !== undefined && isFunctionDeclaration(declared)) return declared;
    if (
      declared === undefined ||
      !isVariableDeclaration(declared) ||
      !isVariableDeclarationList(declared.parent) ||
      !/^const\b/u.test(declared.parent.getText(declared.getSourceFile())) ||
      declared.initializer === undefined
    )
      return undefined;
    value = unwrapped(declared.initializer);
  }
}

/** A synchronous direct return after optional literal directives performs no earlier mapper work. */
function mapperReturn(fn: Mapper | undefined): Expression | undefined {
  if (fn === undefined) return undefined;
  if (
    answersLater(fn) ||
    parametersOf(fn).some((parameter) => {
      return (
        !isIdentifier(parameter.name) ||
        parameter.initializer !== undefined ||
        parameter.dotDotDotToken !== undefined
      );
    })
  )
    return undefined;
  const { body } = fn;
  if (body === undefined) return undefined;
  if (!isBlock(body)) return body;
  const statements = [...body.statements];
  const last = statements.pop();
  return last !== undefined &&
    isReturnStatement(last) &&
    statements.every(
      (statement) => isExpressionStatement(statement) && isStringLiteral(statement.expression),
    )
    ? last.expression
    : undefined;
}

/** The optional syntax list excludes a leading this declaration, which consumes no runtime input. */
function parametersOf(fn: {
  readonly parameters: readonly ParameterDeclaration[];
}): readonly ParameterDeclaration[] {
  const parameters = fn.parameters;
  const [first, ...rest] = parameters;
  return first !== undefined && isIdentifier(first.name) && first.name.text === 'this'
    ? rest
    : parameters;
}

/** Each call's answer of `quietArguments`, read once: every slot of a call asks the same. */
const QUIET_CALLS = {
  original: new WeakMap<CallExpression, boolean>(),
  held: new WeakMap<CallExpression, boolean>(),
};

/** Whether the arguments of `call` are quiet (`quietArguments`), whichever slot is read. */
function quietCall(call: CallExpression, callback: Expression, held: boolean): boolean {
  const answers = held ? QUIET_CALLS.held : QUIET_CALLS.original;
  const known = answers.get(call);
  if (known !== undefined) return known;
  const quiet = quietArguments(call.arguments, callback, held);
  answers.set(call, quiet);
  return quiet;
}

/** Every original argument is evaluated, including ignored tails and finite spread containers. */
function quietArguments(args: readonly Expression[], callback: Expression, held: boolean): boolean {
  const pending = [...args];
  const seen = new Set<Expression>();
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (value === callback || unwrapped(value) === unwrapped(callback)) continue;
    if (framedQuietInputs([value], NATIVES) || (held && quietPromiseInput(value, callback)))
      continue;
    const source = framedQuietSource(isSpreadElement(value) ? value.expression : value, false);
    if (source === undefined || seen.has(source) || !isArrayLiteralExpression(source)) return false;
    seen.add(source);
    pending.push(...source.elements);
  }
  return true;
}

/** A single unchanged native resolve keeps its written input as a possible fulfillment. */
function quietPromiseInput(expression: Expression, callback: Expression): boolean {
  const value = unwrapped(expression);
  return (
    isCallExpression(value) &&
    value.arguments.length === 1 &&
    framedNativeConstructor(value.expression, PROMISE_RESOLVE) &&
    unchangedNativeBind(value.expression, value, PROMISE, (name) =>
      quietMapperResolveRead(name, callback),
    ) &&
    framedQuietInputs(value.arguments, NATIVES)
  );
}

/** A closed mapper's native resolve reads its own first input after array creation. */
function quietMapperResolveRead(name: Identifier, callback: Expression): boolean {
  const fn = mapperOf(callback);
  const returned = mapperReturn(fn);
  const call = returned === undefined ? undefined : unwrapped(returned);
  if (fn === undefined || call === undefined || !isCallExpression(call)) return false;
  const method = unwrapped(call.expression);
  const input = call.arguments[0];
  return (
    isPropertyAccessExpression(method) &&
    method.expression === name &&
    framedNativeConstructor(method, PROMISE_RESOLVE) &&
    call.arguments.length === 1 &&
    input !== undefined &&
    !isSpreadElement(input) &&
    inputReturn(fn, input)
  );
}

/** Original inputs and fresh native Error constructions retain their own words and source owner. */
function originalError(source: Expression, consumer: Expression): boolean {
  if (!framedOriginCoowned(source, consumer)) return false;
  if (framedNativeErrorInput(source, consumer, undefined, false)) return true;
  const value = unwrapped(source);
  return (
    (isCallExpression(value) || isNewExpression(value)) &&
    framedNativeErrorCreation(value, ERRORS) &&
    (value.arguments ?? []).every((argument) => framedQuietData(argument))
  );
}
