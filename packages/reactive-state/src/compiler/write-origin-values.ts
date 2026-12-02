import {
  type CallExpression,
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
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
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
  declaration: Variable,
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

/** A value what is written may be — or, `deep`, may hold at a member. */
export interface Source {
  readonly node: Expression;
  readonly deep: boolean;
}

/** What `each`, a value a call is handed or an array holds, holds: what it spreads, of a spread. */
export function elementSource(each: Expression, deep = true): Source {
  return { node: isSpreadElement(each) ? each.expression : each, deep };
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
