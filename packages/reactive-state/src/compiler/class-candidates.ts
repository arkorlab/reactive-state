import {
  type ClassDeclaration,
  type Expression,
  type FunctionDeclaration,
  isBinaryExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isExpression,
  isFunctionDeclaration,
  isIdentifier,
  isParameterDeclaration,
  isTypeAssertion,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { selectedValue } from './middleware-selections.ts';
import { assignedTo, declaringOf, type Given, initializedBy } from './write-declarations.ts';

/**
 * Every value a class value may be, through lexical aliases, conditions and the replacements of a
 * binding, as base lookups read it (`cross-inheritance.ts`, `cross-targets.ts`): the classes it may
 * name, what else it may be, which the code does not show to be a class, and whether a pattern or
 * caller can supply a value the code does not show (`unresolved`).
 */

/** The values a class value may be, and whether one a pattern gives a binding stays unread. */
export interface Candidates {
  readonly values: readonly Node[];
  readonly unresolved: boolean;
}

/** A binding an assignment may give another value. */
type Binding = ClassDeclaration | FunctionDeclaration | ParameterDeclaration | VariableDeclaration;

/** Operators whose result may be either operand, before a class is selected. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The lexical values a class alias may be: a name's declaration, an initializer, either branch. */
function localValues(value: Node): readonly Node[] {
  if (isIdentifier(value)) {
    const declared = declaringOf(value);
    if (declared?.own !== undefined) return [declared.own];
    return declared?.variable === undefined ? [] : [declared.variable];
  }
  if (isVariableDeclaration(value) || isParameterDeclaration(value)) {
    return value.initializer === undefined ? [] : [value.initializer];
  }
  if (isConditionalExpression(value)) {
    return [value.whenTrue, value.whenFalse];
  }
  if (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken) {
    return [value.right];
  }
  if (isBinaryExpression(value) && EITHER.has(value.operatorToken.kind)) {
    return [value.left, value.right];
  }
  return isTypeAssertion(value) ? [value.expression] : [];
}

/** Whether `node` declares a binding an assignment may give another value. */
function isBinding(node: Node): node is Binding {
  return (
    isClassDeclaration(node) ||
    isFunctionDeclaration(node) ||
    isVariableDeclaration(node) ||
    isParameterDeclaration(node)
  );
}

/**
 * What assignments give a binding: each whole value, `Parent = class { … }`, and what a pattern
 * selects of a value the code writes, `[Parent] = [class { … }]`, through constants too; a
 * selection the code does not show, `({ Parent } = mod)`, stays unread.
 */
function givenValues(givens: readonly Given[]): Candidates {
  const values: Node[] = [];
  let unresolved = false;
  for (const given of givens) {
    const selected = selectionOf(given);
    if (selected === undefined) unresolved = true;
    else values.push(selected);
  }
  return { values, unresolved };
}

/** A binding pattern selects the queried name, including its default and later assignments. */
function patternValues(value: Node): Candidates | undefined {
  if (!isIdentifier(value)) return undefined;
  const declared = declaringOf(value)?.variable;
  if (declared === undefined || isIdentifier(declared.name)) return undefined;
  const initial = initializedBy(declared, value.text);
  const [source] = initial;
  const assigned = assignedTo(declared, value);
  let supplied = initial;
  if (source !== undefined && source.value === declared.initializer) {
    const chosen = selectionOf(source);
    if (chosen !== undefined && isClassExpression(unwrapped(chosen))) supplied = [source];
  }
  const candidates = givenValues([...supplied, ...assigned]);
  return isParameterDeclaration(declared) ? { ...candidates, unresolved: true } : candidates;
}

/** The value an assignment gives, or what its pattern selects of it; none the code does not show. */
function selectionOf({ value, keys }: Given): Expression | undefined {
  if (keys.length === 0) return value;
  const named = keys.flatMap((key) => (key === undefined ? [] : [key]));
  return named.length === keys.length ? selectedValue(value, named) : undefined;
}

/**
 * The possible class values, stopping at classes rather than inspecting data they retain; a binding
 * keeps what assignments give it beside its declaration, and says where a pattern's stays unread.
 */
export function candidatesOf(value: Node): Candidates {
  const pending = [value];
  const seen = new Set<Node>();
  const values: Node[] = [];
  let unresolved = false;
  while (pending.length > 0) {
    const each = pending.pop();
    if (each === undefined) break;
    const at = isExpression(each) ? unwrapped(each) : each;
    if (seen.has(at)) continue;
    seen.add(at);
    const pattern = patternValues(at);
    const assigned = isBinding(at)
      ? givenValues(assignedTo(at))
      : { values: [], unresolved: false };
    unresolved ||=
      isParameterDeclaration(at) || assigned.unresolved || pattern?.unresolved === true;
    if (isClassDeclaration(at) || isClassExpression(at) || isFunctionDeclaration(at)) {
      values.push(at);
      pending.push(...assigned.values);
      continue;
    }
    const next = pattern?.values ?? [...localValues(at), ...assigned.values];
    if (next.length === 0) values.push(at);
    else pending.push(...next);
  }
  return { values, unresolved };
}

/** The possible class values of `candidatesOf`, whatever stays unread. */
export function possibleValues(value: Node): readonly Node[] {
  return candidatesOf(value).values;
}
