import {
  type BindingElement,
  type BinaryExpression,
  type CallExpression,
  type ClassLikeDeclaration,
  type ElementAccessExpression,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  type GetAccessorDeclaration,
  isArrayLiteralExpression,
  isGetAccessorDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isElementAccessExpression,
  isFunctionDeclaration,
  isIdentifier,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isSpreadElement,
  isTaggedTemplateExpression,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  type PropertyAccessExpression,
  type TaggedTemplateExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';
import { ANY_FIELD } from './framed-pattern-members.ts';
import { selectedValues } from './framed-selected-sources.ts';
import { metadataParameters } from './input-bindings.ts';
import { bindingProjection } from './input-selections.ts';
import type { Constructible, InstanceField } from './instance-fields.ts';
import { quietRestPattern, restElementOf } from './middleware-rest-copies.ts';
import { bindingIdentifiers } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';
import type { CallFrame } from './write-call-frames.ts';
import {
  bindingDefaultOrigins,
  type ConstructorInputs,
  restCopyValues,
  type UnresolvedArguments,
} from './write-constructor-inputs.ts';
import { assignedTo, type Given, type Variable } from './write-declarations.ts';
import type { Invocation } from './write-handed-formals.ts';
import type { SetterInput } from './write-instance-helper-inputs.ts';
import type { UntracedValue } from './write-untraced-arguments.ts';

/** Initial and assigned values of a lexical binding, beside separately indexed retained members. */
export function declaredValues(
  declaration: Variable | FunctionDeclaration,
  name: string,
  declared: Node,
): readonly Given[] {
  if (isFunctionDeclaration(declaration)) return assignedTo(declaration);
  const initial: readonly Given[] =
    declaration.initializer === undefined ? [] : [{ keys: [], value: declaration.initializer }];
  const bound = isIdentifier(declared)
    ? declared
    : bindingIdentifiers(declaration.name).find((candidate) => candidate.text === name);
  return [
    ...(isIdentifier(declaration.name) ? initial : givenApart(declaration, name)),
    ...assignedTo(declaration, bound),
  ];
}

/** A fresh rest assignment supplies member origins while keeping a distinct shell. */
export function assignedOrigins(
  declaration: Variable | FunctionDeclaration,
  name: Identifier,
  deep: boolean,
): readonly Given[] {
  const given = assignedTo(declaration, name);
  return deep ? given : given.filter((source) => source.rest !== true);
}

/** What `name`, of the pattern `declaration` takes apart, is given: of the keys it is taken by, and each default given along them. */
function givenApart(declaration: Variable, name: string): readonly Given[] {
  const { initializer } = declaration;
  const { defaults, keys } = takenApart(declaration.name, name);
  return [...(initializer === undefined ? [] : [{ keys, value: initializer }]), ...defaults];
}

export type InstanceRead = PropertyAccessExpression | ElementAccessExpression;

/** A getter runs on one possible construction at the point where the application read it. */
export interface InstanceReceiver {
  readonly site: NewExpression | CallExpression;
  readonly result: Expression;
  readonly holder: Expression;
  readonly observation: Expression;
}

export function isInstanceRead(node: Node | undefined): node is InstanceRead {
  return (
    node !== undefined && (isPropertyAccessExpression(node) || isElementAccessExpression(node))
  );
}

export interface StaticReadReceiver {
  readonly owner: ClassLikeDeclaration;
  readonly observation: Expression | undefined;
}

/** A value what is written may be — or, `deep`, may hold at a member. */
export interface Source {
  /** The consumer awaits this result, including through a source function returning it. */
  readonly awaited?: boolean | undefined;
  readonly node: Expression;
  readonly deep: boolean;
  /** The class of a static read, or the observed instance on which a getter ran. */
  readonly receiver?: StaticReadReceiver | InstanceReceiver;
  /** A forwarded setter input switches to its outer frame, or explicitly leaves setter scope. */
  readonly setter?: SetterInput | null;
  /** Collection payloads and returned instance fields retain the invocation that supplied their inputs. */
  readonly collectionFrame?: CallFrame | null;
}

export function isInstanceReceiver(receiver: Source['receiver']): receiver is InstanceReceiver {
  return receiver !== undefined && 'site' in receiver;
}

type SetterVisits = Map<SetterInput | undefined, Set<Expression>>;
type ReceiverVisits = Map<Source['receiver'], SetterVisits>;
type SourceVisits = Map<CallFrame | undefined, ReceiverVisits>;

/** Awaiting an expression and inspecting a raw value or its contents are independent reads. */
export function sourceVisitor(): (source: Source, node: Expression) => boolean {
  const raw: readonly [SourceVisits, SourceVisits] = [new Map(), new Map()];
  const settled: readonly [SourceVisits, SourceVisits] = [new Map(), new Map()];
  return (source, node) => {
    const modes = source.awaited === true ? settled : raw;
    return visitedSource(source.deep ? modes[1] : modes[0], source, node);
  };
}

/** Reads are independent for each observed receiver and each supplied argument frame. */
function visitedSource(seen: SourceVisits, source: Source, node: Expression): boolean {
  const frame = source.collectionFrame ?? undefined;
  const receivers = seen.get(frame) ?? new Map<Source['receiver'], SetterVisits>();
  const setters =
    receivers.get(source.receiver) ?? new Map<SetterInput | undefined, Set<Expression>>();
  const setter = source.setter ?? undefined;
  const nodes = setters.get(setter) ?? new Set<Expression>();
  if (nodes.has(node)) return true;
  nodes.add(node);
  setters.set(setter, nodes);
  receivers.set(source.receiver, setters);
  seen.set(frame, receivers);
  return false;
}

/** A subexpression keeps the current scopes until a source explicitly changes them. */
export function followSources(
  pending: Source[],
  sources: readonly Source[],
  current: Source,
): void {
  const setter = current.setter ?? undefined;
  const collectionFrame = current.collectionFrame ?? undefined;
  const { receiver } = current;
  for (const source of sources) {
    pending.push({
      ...(receiver !== undefined && { receiver }),
      ...(setter !== undefined && { setter }),
      ...(collectionFrame !== undefined && { collectionFrame }),
      ...source,
    });
  }
}

/** A setter formal reads its actual in the caller and selected defaults in its own scope. */
export function setterInputSources(
  parameter: ParameterDeclaration,
  name: string,
  { deep, setter: frame }: Source,
): readonly Source[] | undefined {
  let owner = frame ?? undefined;
  while (
    owner !== undefined &&
    !Object.is(owner.helper?.declaration ?? owner.declaration, parameter.parent)
  )
    owner = owner.outer;
  const setter = owner;
  if (setter === undefined) return undefined;
  const actuals =
    setter.helper === undefined
      ? [elementSource(setter.value, deep || !isIdentifier(parameter.name))]
      : helperInputSources(setter.helper, parameter, { name, deep });
  const sources: Source[] = actuals.map((source) => ({ ...source, setter: setter.outer ?? null }));
  if (setter.defaults.size === 0) return sources;
  for (const origin of bindingDefaultOrigins(parameter, name)) {
    if ((deep || !origin.rest) && setter.defaults.has(origin.initializer))
      sources.push({ ...elementSource(origin.value, deep || origin.deep), setter });
  }
  return sources;
}

interface HelperRead {
  readonly name: string;
  readonly deep: boolean;
}

/** A rest parameter's array is fresh, while a binding taken from it can be an actual argument. */
function helperInputSources(
  { declaration, inputs }: NonNullable<SetterInput['helper']>,
  parameter: ParameterDeclaration,
  read: HelperRead,
): readonly Source[] {
  const index = metadataParameters(declaration).indexOf(parameter);
  if (index === -1) return [];
  const rest = parameter.dotDotDotToken !== undefined;
  const name = parameter.name;
  if (rest && !isIdentifier(name)) return destructuredRestSources(inputs, name, index, read);
  if (rest && !read.deep) return [];
  return actualSources(argumentValues(inputs, index, rest), read.deep || !isIdentifier(name));
}

function actualSources(
  { values, carriers }: UnresolvedArguments,
  deep: boolean,
): readonly Source[] {
  return [
    ...values.map((value) => elementSource(value, deep || isSpreadElement(value))),
    ...carriers.map((value) => elementSource(value, true)),
  ];
}

/** Exact selections keep their requested depth. An unread projection keeps its source carrier. */
function destructuredRestSources(
  inputs: ConstructorInputs,
  binding: ParameterDeclaration['name'],
  start: number,
  { name, deep }: HelperRead,
): readonly Source[] {
  const projection = bindingProjection(binding, name, []);
  if (projection === undefined) return actualSources(argumentValues(inputs, start, true), true);
  if (!deep && projection.fresh) return [];
  const [position, ...path] = projection.steps;
  if (position?.key === 'length') return [];
  const offset = Number(position?.key);
  if (!Number.isSafeInteger(offset) || offset < 0 || String(offset) !== position?.key)
    return actualSources(argumentValues(inputs, start, true), true);
  const values = argumentValues(inputs, start + offset, projection.fresh && path.length === 0);
  if (path.length === 0) return actualSources(values, deep);
  if (projection.fresh) {
    const bound = bindingIdentifiers(binding).find((each) => each.text === name);
    const rest = bound === undefined ? undefined : restElementOf(bound);
    if (rest === undefined || !isObjectBindingPattern(rest.parent) || !quietRestPattern(rest))
      return actualSources(values, deep);
    const prefix = path.slice(0, -1).map(({ key }) => key ?? ANY_FIELD);
    return nestedRestSources(values, rest, prefix, inputs.site);
  }
  const keys = path.map(({ key }) => key ?? ANY_FIELD);
  const selected = values.values.flatMap((value) => {
    if (isSpreadElement(value)) return [elementSource(value, true)];
    return selectedValues(value, keys, inputs.site).map((entry) =>
      elementSource(entry.value, deep || entry.keys.length > 0),
    );
  });
  return [...selected, ...values.carriers.map((value) => elementSource(value, true))];
}

/** A nested rest source is selected before its own copied fields can be traced. */
function nestedRestSources(
  { values, carriers }: UnresolvedArguments,
  rest: BindingElement,
  prefix: readonly string[],
  at: Node,
): readonly Source[] {
  const sources = values.flatMap((value) => {
    if (isSpreadElement(value)) return [elementSource(value)];
    return selectedValues(value, prefix, at).flatMap((entry) => {
      const copied = entry.keys.length === 0 ? restCopyValues(entry.value, rest) : [entry.value];
      return copied.map((member) => elementSource(member));
    });
  });
  return [...sources, ...carriers.map((value) => elementSource(value))];
}

/** Read proved positions, leaving arguments after an unknown spread possible. */
function argumentValues(
  { given, site, unknownFrom, supplied, unresolved }: ConstructorInputs,
  index: number,
  rest: boolean,
): UnresolvedArguments {
  const end = rest ? given.length : index + 1;
  const fixed = given.slice(index, end).filter((value) => value !== undefined);
  if (unknownFrom === undefined || (!rest && index < unknownFrom))
    return { values: fixed, carriers: [] };
  if (unresolved !== undefined)
    return { values: [...fixed, ...unresolved.values], carriers: unresolved.carriers };
  const args = supplied ?? site.arguments ?? [];
  const prefix = framedArgumentPrefix(site, args, Infinity);
  return {
    values: [...fixed, ...prefix.values.slice(unknownFrom), ...framedPossibleArguments(prefix)],
    carriers: args.filter((each) => isSpreadElement(each)),
  };
}

/** The operators whose expression may be either operand. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The operands an expression of `at`'s operator may be: either of `||`, `&&`, `??`; the right of `=` and `,`. */
export function operandSources(
  at: BinaryExpression,
  deep: boolean,
  awaited?: boolean,
): readonly Source[] {
  const operator = at.operatorToken.kind;
  const right = { node: at.right, deep, awaited };
  if (operator === SyntaxKind.EqualsToken || operator === SyntaxKind.CommaToken) return [right];
  return EITHER.has(operator) ? [{ node: at.left, deep, awaited }, right] : [];
}

/** What `each`, a value a call is handed or an array holds, holds: what it spreads, of a spread. */
export function elementSource(each: Expression, deep = true): Source {
  return { node: isSpreadElement(each) ? each.expression : each, deep };
}

/** A helper's argument expression keeps the frame in which the caller evaluated it. */
export function collectionSource({ value, frames }: UntracedValue, deep = true): Source {
  return { ...elementSource(value, deep), collectionFrame: frames ?? null };
}

/** Group immediate field values by their lexical owner and defer conditional writes to this receiver. */
export function addFieldSources(
  made: Constructible,
  fields: readonly InstanceField[],
  scopes: Map<Node, Source[]>,
): Map<Expression, readonly Source[]> {
  const defaults = new Map<Expression, Source[]>();
  for (const { owner = made, value, fromDefault, setter } of fields) {
    const source = { ...elementSource(value), ...(setter !== undefined && { setter }) };
    if (fromDefault !== undefined) {
      const values = defaults.get(fromDefault) ?? [];
      values.push(source);
      defaults.set(fromDefault, values);
      continue;
    }
    const sources = scopes.get(owner) ?? [];
    sources.push(source);
    scopes.set(owner, sources);
  }
  return defaults;
}

/** What a call hands what it runs: the callee's receiver and its arguments, each with what it holds. */
export function handedSources(
  call: CallExpression | NewExpression | TaggedTemplateExpression,
  invocation?: Invocation,
  keepWritten = false,
): readonly Source[] {
  const tagged = isTaggedTemplateExpression(call);
  const callee = unwrapped(tagged ? call.tag : call.expression);
  const member = isPropertyAccessExpression(callee) || isElementAccessExpression(callee);
  const receiver = member ? [callee.expression] : [];
  const given = invocation?.actuals.map(({ value }) => value) ?? [];
  if (!tagged && (keepWritten || invocation === undefined)) given.push(...(call.arguments ?? []));
  return [...receiver, ...given].map((each) => elementSource(each));
}

/** Data held by a literal, or undefined when one of its getters may return an enclosing formal. */
export function literalSources(
  value: Expression,
  captured: (getter: GetAccessorDeclaration) => boolean,
): readonly Source[] | undefined {
  if (isArrayLiteralExpression(value)) return value.elements.map((each) => elementSource(each));
  const sources: Source[] = [];
  if (!isObjectLiteralExpression(value)) return sources;
  for (const member of value.properties) {
    if (isPropertyAssignment(member)) sources.push({ node: member.initializer, deep: true });
    else if (isShorthandPropertyAssignment(member) && isIdentifier(member.name))
      sources.push({ node: member.name, deep: true });
    else if (isSpreadAssignment(member)) sources.push({ node: member.expression, deep: true });
    else if (isGetAccessorDeclaration(member) && captured(member)) return undefined;
  }
  return sources;
}
