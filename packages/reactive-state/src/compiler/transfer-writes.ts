import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralElementLike,
  type SpreadAssignment,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { calledMember, literalName, unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { prototypeInitializer } from './exported-prototypes.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { initializerOf, takenApartOf } from './framed-declarations.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedNativeConstructor, framedSourceValues } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { constantValue } from './numbers.ts';
import { metEntries } from './transfer-entries.ts';
import { transferSetInputs } from './transfer-set-inputs.ts';
import {
  assignedTo,
  declaringOf,
  type Given,
  importedAt,
  memberName,
} from './write-declarations.ts';
import { afterMember, membersGiven } from './write-members.ts';
import { nativeBoundPrefixArguments } from './write-prototype-arguments.ts';

/** Native cloning and message transfer lists detach their source-held transferable entries. */

interface ForwardedMessage {
  readonly source: Expression;
  readonly given: readonly Expression[];
  readonly nativePath?: string;
}
type MessageKind = 'port' | 'window' | 'either';
const CLONE = new Set(['structuredClone']);
const CHANNEL = new Set(['MessageChannel']);
const WORKER = new Set(['Worker']);
const SHARED = new Set(['SharedWorker']);
const ARRAY_INDEX = { end: 4_294_967_295 } as const;

/** Only native source-known message and clone calls supply forwarded transfer positions. */
export function transferWrites(
  call: CallExpression,
  forwarded?: ForwardedMessage,
): readonly Node[] | undefined {
  const source = forwarded?.source ?? unwrapped(call.expression);
  const given = forwarded?.given ?? call.arguments;
  const clone = cloneArguments(call, forwarded);
  if (clone !== undefined)
    return nativeArgumentAt(call, clone, 1).flatMap((value) => transferredBy(value));
  const kind = messageKind(source);
  if (kind === undefined) return undefined;
  const targets = nativeArgumentAt(call, given, 1).flatMap((value) =>
    messageOptions(value, kind !== 'window'),
  );
  if (kind === 'port') return targets;
  return [
    ...targets,
    ...nativeArgumentAt(call, given, 2).flatMap((value) => transferTargets(value)),
  ];
}

/** Unresolved native clone options retain only their selected transfer member for import following. */
export function cloneTransferSelections(
  call: CallExpression,
  forwarded?: ForwardedMessage,
): readonly Given[] {
  const clone = cloneArguments(call, forwarded);
  if (clone === undefined) return [];
  return nativeArgumentAt(call, clone, 1).flatMap((value): readonly Given[] => {
    const inherited = inheritedTransferSelections(value);
    return [...inherited, ...assignedTransfers(value)];
  });
}

/** Native clone wrappers keep their written argument positions; other call answers stay opaque. */
function cloneArguments(
  call: CallExpression,
  forwarded: ForwardedMessage | undefined,
): readonly Expression[] | undefined {
  const source = forwarded?.source ?? unwrapped(call.expression);
  if (
    forwarded?.nativePath === 'structuredClone' ||
    globalPathOf(source)?.join('.') === 'structuredClone'
  )
    return forwarded?.given ?? call.arguments;
  const native = framedNativeArguments(call, CLONE);
  if (native !== undefined && !native.constructed) return native.args;
  const bound = boundCallOf(call);
  return bound !== undefined && framedNativeConstructor(bound.source, CLONE)
    ? (nativeBoundPrefixArguments(call, CLONE, 2, bound) ?? [
        ...bound.binding.arguments.slice(1),
        ...call.arguments,
      ])
    : undefined;
}

/** Window uses a target origin or options; ports/workers additionally accept a transfer array. */
function messageOptions(value: Expression, list: boolean): readonly Node[] {
  const selected = patternValue(value);
  if (isObjectLiteralExpression(selected)) return transferredBy(value);
  const projected = selectedOptionValue(value);
  const targets = projected === undefined ? [] : transferredBy(projected);
  return list ? [...targets, ...transferTargets(value)] : targets;
}

/** Explicit globals or source-known native receiver methods establish the platform signature. */
function messageKind(source: Expression): MessageKind | undefined {
  const path = globalPathOf(unwrapped(source))?.join('.');
  if (path === 'postMessage') {
    const member = calledMember(unwrapped(source));
    return member !== undefined && globalPathOf(unwrapped(member.of))?.join('.') === 'window'
      ? 'window'
      : 'either';
  }
  if (path === 'Window.prototype.postMessage') return 'window';
  if (path === 'MessagePort.prototype.postMessage' || path === 'Worker.prototype.postMessage')
    return 'port';
  const member = calledMember(unwrapped(source));
  return member?.name === 'postMessage' ? receiverKind(member.of) : undefined;
}

/** Whole aliases and native channel port selections retain their written receiver identity. */
function receiverKind(node: Expression): MessageKind | undefined {
  let value = unwrapped(node);
  const seen = new Set<Expression>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    if (identifierPort(value)) return 'port';
    const initial = initializerOf(value);
    if (initial === undefined) return undefined;
    value = unwrapped(initial);
  }
  return nativePort(value) ? 'port' : undefined;
}

/** Channel destructuring and the native worker import name establish a port binding. */
function identifierPort(value: Expression): boolean {
  if (!isIdentifier(value)) return false;
  const taken = takenApartOf(value);
  if (taken !== undefined && (taken.key === 'port1' || taken.key === 'port2'))
    return nativeConstruction(taken.of, CHANNEL);
  const imported = importedAt(value, value.text);
  return (
    (imported?.specifier === 'node:worker_threads' || imported?.specifier === 'worker_threads') &&
    imported.name === 'parentPort'
  );
}

/** Native worker instances and selected channel ports accept the transfer-list signature. */
function nativePort(value: Expression): boolean {
  if (nativeConstruction(value, WORKER)) return true;
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return false;
  const key = isPropertyAccessExpression(value) ? value.name.text : literalName(value);
  if (key === 'port1' || key === 'port2') return nativeConstruction(value.expression, CHANNEL);
  return key === 'port' && nativeConstruction(value.expression, SHARED);
}

/** A native constructor remains native under the existing lexical whole-alias proof. */
function nativeConstruction(node: Expression, names: ReadonlySet<string>): boolean {
  const value = patternValue(node);
  if (!isNewExpression(value)) return false;
  if (framedNativeConstructor(value.expression, names)) return true;
  const constructor = unwrapped(value.expression);
  if (!isIdentifier(constructor)) return false;
  const imported = importedAt(constructor, constructor.text);
  return (
    imported !== undefined &&
    (imported.specifier === 'node:worker_threads' || imported.specifier === 'worker_threads') &&
    names.has(imported.name)
  );
}

/** Native options read their nearest own transfer field before an explicitly written prototype. */
function transferredBy(options: Expression | undefined): readonly Node[] {
  if (options === undefined) return [];
  const targets: Node[] = [...assignedTransferTargets(options)];
  const projected = selectedOptionValue(options);
  const pending = projected === undefined ? [options] : [options, projected];
  const seen = new Set<Expression>();
  for (let expression = pending.pop(); expression !== undefined; expression = pending.pop()) {
    const value = patternValue(expression);
    if (!isObjectLiteralExpression(value) || seen.has(value)) continue;
    seen.add(value);
    const own = ownTransferTargets(value);
    targets.push(...own.targets);
    if (own.replacesEarlier) continue;
    const prototype = prototypeInitializer(value);
    if (prototype !== undefined) pending.push(prototype);
  }
  return targets;
}

/** Fixed literal option member selections add a source without replacing the opaque original. */
function selectedOptionValue(options: Expression): Expression | undefined {
  const keys: string[] = [];
  let value = patternValue(options);
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = isPropertyAccessExpression(value) ? value.name.text : literalName(value);
    if (key === undefined) return undefined;
    keys.unshift(key);
    value = patternValue(value.expression);
  }
  if (keys.length === 0) return undefined;
  for (const key of keys) {
    if (!isObjectLiteralExpression(value)) return undefined;
    const selected = literalAssignedMember(value, key);
    if (selected === undefined) return undefined;
    value = patternValue(selected);
  }
  return isObjectLiteralExpression(value) ? value : undefined;
}

/** Literal own data and accessors shadow the prototype regardless of their source position. */
function ownTransferTargets(value: Expression): TransferOption {
  if (!isObjectLiteralExpression(value)) return { targets: [], replacesEarlier: false };
  const targets: Node[] = [];
  const pending = [...value.properties];
  const seen = new Set<Expression>([value]);
  for (let property = pending.pop(); property !== undefined; property = pending.pop()) {
    if (isSpreadAssignment(property)) {
      targets.push(...(spreadTransfers(property.expression, pending, seen) ?? []));
      continue;
    }
    const selected = propertyTransfers(property, value);
    if (selected === undefined) continue;
    targets.push(...selected.targets);
    if (selected.replacesEarlier) return { targets, replacesEarlier: true };
  }
  return { targets, replacesEarlier: false };
}

/** Opaque prototype expressions keep the selected member's original lexical import context. */
function inheritedTransferSelections(options: Expression): readonly Given[] {
  const selected: Given[] = [];
  const pending = [options];
  const seen = new Set<Expression>();
  for (let expression = pending.pop(); expression !== undefined; expression = pending.pop()) {
    const value = patternValue(expression, true);
    if (seen.has(value)) continue;
    seen.add(value);
    if (!isObjectLiteralExpression(value)) {
      selected.push({ value: expression, keys: ['transfer'] });
      continue;
    }
    if (ownTransferTargets(value).replacesEarlier) continue;
    const prototype = prototypeInitializer(value);
    if (prototype !== undefined) pending.push(prototype);
  }
  return selected;
}

/** Possible written transfer-member replacements, with the original RHS selection intact. */
function assignedTransfers(options: Expression): readonly Given[] {
  const selected = ['transfer'];
  let root = unwrapped(options);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root)) {
    const key = isPropertyAccessExpression(root) ? root.name.text : literalName(root);
    if (key === undefined) return [];
    selected.unshift(key);
    root = unwrapped(root.expression);
  }
  if (!isIdentifier(root)) return [];
  return membersGiven(root).flatMap((given): readonly Given[] => {
    if (given.path.length > selected.length) return [];
    const rest = afterMember(selected, given.path);
    return rest === undefined ? [] : [{ value: given.value, keys: [...given.keys, ...rest] }];
  });
}

/** Native message options use the same replacements without losing fixed literal RHS selectors. */
function assignedTransferTargets(options: Expression): readonly Node[] {
  return assignedTransfers(options).flatMap((given) => transferTargets(assignedValue(given)));
}

/** The written RHS selection, or its holder where a literal cannot establish that selection. */
function assignedValue({ value, keys }: Given): Expression {
  let selected = value;
  for (const key of keys) {
    const next = key === undefined ? undefined : literalAssignedMember(selected, key);
    if (next === undefined) return selected;
    selected = next;
  }
  return selected;
}

/** Possible list entries written at an array index, retaining their original RHS selection. */
function assignedEntries(list: Expression): readonly Expression[] {
  if (!isIdentifier(list)) return [];
  return membersGiven(list).flatMap((given) => {
    if (given.path.length !== 1) return [];
    const [key] = given.path;
    if (key !== undefined && (!/^(?:0|[1-9]\d*)$/u.test(key) || Number(key) >= ARRAY_INDEX.end))
      return [];
    return [assignedValue(given)];
  });
}

/** Only written literal data selects a replacement member; opaque values keep their holder. */
function literalAssignedMember(expression: Expression, key: string): Expression | undefined {
  const value = patternValue(expression);
  if (isArrayLiteralExpression(value)) return literalAssignedElement(value, key);
  if (!isObjectLiteralExpression(value)) return undefined;
  for (const property of value.properties.toReversed()) {
    if (isSpreadAssignment(property)) return undefined;
    const name = memberName(property.name);
    if (name === undefined) return undefined;
    if (name !== key) continue;
    if (isPropertyAssignment(property)) return property.initializer;
    return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
      ? property.name
      : undefined;
  }
  return undefined;
}

/** A fixed written array element where no spread can shift the requested index. */
function literalAssignedElement(value: Expression, key: string): Expression | undefined {
  if (!isArrayLiteralExpression(value)) return undefined;
  if (value.elements.some((element) => isSpreadElement(element))) return undefined;
  const index = Number(key);
  return String(index) === key ? value.elements[index] : undefined;
}

interface TransferOption {
  readonly targets: readonly Node[];
  readonly replacesEarlier: boolean;
}

/** A definite transfer field replaces prior lists; an unknown key retains both possibilities. */
function propertyTransfers(
  property: Exclude<ObjectLiteralElementLike, SpreadAssignment>,
  options: Expression,
): TransferOption | undefined {
  const key = optionKey(property);
  if (key === undefined) {
    return { targets: transferTargets(options), replacesEarlier: false };
  }
  if (key !== 'transfer') {
    return undefined;
  }
  const targets = isPropertyAssignment(property)
    ? transferTargets(property.initializer)
    : shorthandTargets(property);
  return { targets, replacesEarlier: true };
}

/** The selected native option reads its shorthand list or its own written getter's answers. */
function shorthandTargets(property: ObjectLiteralElementLike): readonly Node[] {
  if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
    return transferTargets(property.name);
  if (isGetAccessorDeclaration(property))
    return answersOf(property).flatMap((answer) => transferTargets(answer));
  return isSetAccessorDeclaration(property) ? pairedGetterTargets(property) : [];
}

/** Only a same-literal getter can pair with a setter; intervening definite data replaces it. */
function pairedGetterTargets(property: ObjectLiteralElementLike): readonly Node[] {
  const object = property.parent;
  if (!isObjectLiteralExpression(object)) return [];
  const before = object.properties.slice(0, object.properties.indexOf(property));
  const targets: Node[] = [];
  for (const earlier of before.toReversed()) {
    if (isSpreadAssignment(earlier)) {
      if (spreadOwnsTransfer(earlier.expression)) break;
      continue;
    }
    const key = literalOptionKey(earlier);
    if (key !== undefined && key !== 'transfer') continue;
    if (isGetAccessorDeclaration(earlier))
      targets.push(...answersOf(earlier).flatMap((answer) => transferTargets(answer)));
    if (key === 'transfer' && !isSetAccessorDeclaration(earlier)) break;
  }
  return targets;
}

/** Only literal spread data proves an earlier getter was replaced before the setter was defined. */
function spreadOwnsTransfer(expression: Expression): boolean {
  const pending = [expression];
  const seen = new Set<Expression>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const value = unwrapped(at);
    if (seen.has(value) || !isObjectLiteralExpression(value)) continue;
    seen.add(value);
    for (const property of value.properties) {
      if (isSpreadAssignment(property)) pending.push(property.expression);
      else if (literalOptionKey(property) === 'transfer') return true;
    }
  }
  return false;
}

/** A native option's literal or constant key, without inferring a dynamic property name. */
function optionKey(property: Exclude<ObjectLiteralElementLike, SpreadAssignment>) {
  const { name } = property;
  return isComputedPropertyName(name)
    ? constantValue(name.expression, fixedKeyInitializer)
    : name.text;
}

/** Only immutable lexical bindings prove a computed key from their initializer. */
function fixedKeyInitializer(name: Identifier): Expression | undefined {
  const selected = frameBindingOf(name);
  if (
    selected === undefined ||
    selected.keys.length > 0 ||
    !isVariableDeclaration(selected.binding)
  )
    return undefined;
  const declaration = selected.binding;
  return isVariableDeclarationList(declaration.parent) &&
    /^const\b/u.test(declaration.parent.getText(declaration.getSourceFile()))
    ? declaration.initializer
    : undefined;
}

/** Mutable key aliases cannot establish the negative proof that an earlier getter was replaced. */
function literalOptionKey(property: Exclude<ObjectLiteralElementLike, SpreadAssignment>) {
  const { name } = property;
  return isComputedPropertyName(name) ? constantValue(name.expression) : name.text;
}

/** Adds a known options spread's properties, or reads an unknown spread as what may be transferred. */
function spreadTransfers(
  expression: Expression,
  pending: ObjectLiteralElementLike[],
  seen: Set<Expression>,
): readonly Node[] | undefined {
  const spread = patternValue(expression);
  if (!isObjectLiteralExpression(spread)) {
    return transferTargets(expression);
  }
  if (seen.has(spread)) {
    return [];
  }
  seen.add(spread);
  pending.push(...spread.properties);
  return undefined;
}

/** The buffers a transfer list holds, through list and entry aliases, without following their constructions. */
function transferTargets(list: Expression): readonly Node[] {
  const pending = [list];
  const seen = new Set<Expression>();
  const targets: Node[] = [];
  while (pending.length > 0) {
    const expression = pending.pop();
    if (expression === undefined) {
      break;
    }
    const value = unwrapped(expression);
    if (seen.has(value)) {
      continue;
    }
    seen.add(value);
    pending.push(...assignedEntries(value));
    if (isArrayLiteralExpression(value)) {
      pending.push(...value.elements);
      continue;
    }
    if (isSpreadElement(value)) {
      pending.push(value.expression, ...transferSetInputs(value.expression));
      continue;
    }
    const choices = transferChoices(value);
    if (choices !== undefined) {
      pending.push(...choices);
      continue;
    }
    const declared = transferAliases(value);
    if (declared === undefined) {
      targets.push(value);
    } else {
      pending.push(...declared, ...bindingEntries(value, declared));
    }
  }
  return targets;
}

/** A written selection retains the operands that can supply the transferred value. */
function transferChoices(value: Expression): readonly Expression[] | undefined {
  return isConditionalExpression(value) || isBinaryExpression(value)
    ? framedSourceValues(value)
    : undefined;
}

/** What a list binding written as an array holds of the calls it meets; an entry's alias holds none. */
function bindingEntries(value: Expression, declared: readonly Expression[]): readonly Expression[] {
  return isIdentifier(value) && declared.some((each) => isArrayLiteralExpression(each))
    ? metEntries(value)
    : [];
}

/** Whole binding candidates of a list alias, without inferring the construction that makes an entry. */
function transferAliases(value: Expression): readonly Expression[] | undefined {
  if (!isIdentifier(value)) return undefined;
  const initial = initializerOf(value);
  const variable = declaringOf(value)?.variable;
  const assigned = variable === undefined ? [] : assignedTo(variable, value);
  if (assigned.some(({ keys }) => keys.length > 0)) return undefined;
  const values = [
    ...(initial === undefined ? [] : [initial]),
    ...assigned.map(({ value: given }) => given),
  ].map((each) => unwrapped(each));
  return values.length > 0 &&
    values.every((each) => {
      return (
        isIdentifier(each) ||
        isArrayLiteralExpression(each) ||
        isObjectLiteralExpression(each) ||
        transferChoices(each) !== undefined
      );
    })
    ? values
    : undefined;
}

/** What a pattern's name is declared of, through other names; itself where it shows none. */
function patternValue(node: Expression, retainAssigned = false): Expression {
  let value = unwrapped(node);
  const seen = new Set<Expression>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const binding = retainAssigned ? declaringOf(value)?.variable : undefined;
    if (binding !== undefined && assignedTo(binding, value).length > 0) break;
    const declared = initializerOf(value);
    if (declared === undefined) {
      break;
    }
    value = unwrapped(declared);
  }
  return value;
}
