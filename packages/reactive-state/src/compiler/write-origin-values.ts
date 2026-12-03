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
  type PropertyAccessExpression,
  type TaggedTemplateExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { Constructible, InstanceField } from './instance-fields.ts';
import { bindingIdentifiers } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';
import { assignedTo, type Given, type Variable } from './write-declarations.ts';
import type { Invocation } from './write-handed-formals.ts';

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
  readonly observation: InstanceRead;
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
}

export function isInstanceReceiver(receiver: Source['receiver']): receiver is InstanceReceiver {
  return receiver !== undefined && !('kind' in receiver);
}

/** Each shallow or deep read is independent for each possible getter receiver. */
export function visitedSource(
  seen: Map<Source['receiver'], Set<Expression>>,
  source: Source,
  node: Expression,
): boolean {
  const nodes = seen.get(source.receiver) ?? new Set<Expression>();
  if (nodes.has(node)) return true;
  nodes.add(node);
  seen.set(source.receiver, nodes);
  return false;
}

/** A getter keeps its receiver through subexpressions until another getter binds its own. */
export function followSources(
  pending: Source[],
  sources: readonly Source[],
  current: Source,
): void {
  for (const source of sources) {
    pending.push(
      current.receiver === undefined || source.receiver !== undefined
        ? source
        : { ...source, receiver: current.receiver },
    );
  }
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
): Map<Expression, readonly Expression[]> {
  const defaults = new Map<Expression, Expression[]>();
  for (const { owner = made, value, fromDefault } of fields) {
    if (fromDefault !== undefined) {
      const values = defaults.get(fromDefault) ?? [];
      values.push(value);
      defaults.set(fromDefault, values);
      continue;
    }
    const sources = scopes.get(owner) ?? [];
    sources.push(elementSource(value));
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
