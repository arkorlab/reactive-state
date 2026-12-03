import {
  type BinaryExpression,
  type CallExpression,
  type ClassLikeDeclaration,
  type ElementAccessExpression,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isElementAccessExpression,
  isFunctionDeclaration,
  isIdentifier,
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
import { bindingIdentifiers } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';
import { bindingDefaultOrigins, type ConstructorInputs } from './write-constructor-inputs.ts';
import { assignedTo, type Given, type Variable } from './write-declarations.ts';
import type { Invocation } from './write-handed-formals.ts';
import type { SetterInput } from './write-instance-helper-inputs.ts';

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

/** A value what is written may be — or, `deep`, may hold at a member. */
export interface Source {
  readonly node: Expression;
  readonly deep: boolean;
  /** The class of a static read, or the observed instance on which a getter ran. */
  readonly receiver?: ClassLikeDeclaration | InstanceReceiver;
  /** A forwarded setter input switches to its outer frame, or explicitly leaves setter scope. */
  readonly setter?: SetterInput | null;
}

export function isInstanceReceiver(receiver: Source['receiver']): receiver is InstanceReceiver {
  return receiver !== undefined && !('kind' in receiver);
}

export type SourceVisits = Map<Source['receiver'], Map<SetterInput | undefined, Set<Expression>>>;

/** Reads are independent for each observed receiver and each actual passed to a setter. */
export function visitedSource(seen: SourceVisits, source: Source, node: Expression): boolean {
  const frames = seen.get(source.receiver) ?? new Map<SetterInput | undefined, Set<Expression>>();
  const setter = source.setter ?? undefined;
  const nodes = frames.get(setter) ?? new Set<Expression>();
  if (nodes.has(node)) return true;
  nodes.add(node);
  frames.set(setter, nodes);
  seen.set(source.receiver, frames);
  return false;
}

/** Subexpressions keep the current receiver and setter scopes until a source explicitly changes them. */
export function followSources(
  pending: Source[],
  sources: readonly Source[],
  current: Source,
): void {
  const setter = current.setter ?? undefined;
  const { receiver } = current;
  for (const source of sources) {
    const useReceiver = receiver !== undefined && source.receiver === undefined;
    const useSetter = setter !== undefined && source.setter === undefined;
    const scoped = useReceiver ? { ...source, receiver } : source;
    pending.push(useSetter ? { ...scoped, setter } : scoped);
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
      ? [setter.value]
      : helperActuals(setter.helper, parameter, { name, deep });
  const sources: Source[] = actuals.map((value) => {
    return {
      ...elementSource(value, deep || !isIdentifier(parameter.name) || isSpreadElement(value)),
      setter: setter.outer ?? null,
    };
  });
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
function helperActuals(
  { declaration, inputs }: NonNullable<SetterInput['helper']>,
  parameter: ParameterDeclaration,
  read: HelperRead,
): readonly Expression[] {
  const index = metadataParameters(declaration).indexOf(parameter);
  if (index === -1) return [];
  if (parameter.dotDotDotToken === undefined) return argumentValues(inputs, index, false);
  if (isIdentifier(parameter.name)) return read.deep ? argumentValues(inputs, index, true) : [];
  return destructuredRestValues(inputs, parameter.name, index, read);
}

/** Map the first binding key into the actual argument list, then select within that value. */
function destructuredRestValues(
  inputs: ConstructorInputs,
  binding: ParameterDeclaration['name'],
  start: number,
  { name, deep }: HelperRead,
): readonly Expression[] {
  const projection = bindingProjection(binding, name, []);
  if (projection === undefined) return argumentValues(inputs, start, true);
  if (!deep && projection.fresh) return [];
  const [position, ...path] = projection.steps;
  const offset = Number(position?.key);
  if (!Number.isSafeInteger(offset) || offset < 0 || String(offset) !== position?.key)
    return argumentValues(inputs, start, true);
  const values = argumentValues(inputs, start + offset, projection.fresh && path.length === 0);
  if (path.length === 0 || projection.fresh) return values;
  const keys = path.map(({ key }) => key ?? ANY_FIELD);
  return values.flatMap((value) =>
    selectedValues(value, keys, inputs.site).map((entry) => entry.value),
  );
}

/** Read proved positions, leaving arguments after an unknown spread possible. */
function argumentValues(
  { given, site, unknownFrom, supplied }: ConstructorInputs,
  index: number,
  rest: boolean,
): readonly Expression[] {
  const fixed = rest ? given.slice(index) : given.slice(index, index + 1);
  if (unknownFrom === undefined || (!rest && index < unknownFrom)) return fixed;
  const args = supplied ?? site.arguments ?? [];
  const prefix = framedArgumentPrefix(site, args, Infinity);
  return [
    ...fixed,
    ...prefix.values.slice(unknownFrom),
    ...framedPossibleArguments(prefix),
    ...args.filter((each) => isSpreadElement(each)),
  ];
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
export function operandSources(at: BinaryExpression, deep: boolean): readonly Source[] {
  const operator = at.operatorToken.kind;
  const right = { node: at.right, deep };
  if (operator === SyntaxKind.EqualsToken || operator === SyntaxKind.CommaToken) return [right];
  return EITHER.has(operator) ? [{ node: at.left, deep }, right] : [];
}

/** What `each`, a value a call is handed or an array holds, holds: what it spreads, of a spread. */
export function elementSource(each: Expression, deep = true): Source {
  return { node: isSpreadElement(each) ? each.expression : each, deep };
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
