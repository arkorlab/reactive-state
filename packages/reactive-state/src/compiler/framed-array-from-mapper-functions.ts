import {
  type ArrowFunction,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  isArrowFunction,
  isBlock,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isReturnStatement,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { answersLater } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedAssignedValues } from './framed-writes.ts';

/** The source callbacks that an Array.from call can name as its mapper. */
export type Mapper = ArrowFunction | FunctionExpression | FunctionDeclaration;

/** The callback identity is immutable; unknown or reassigned local implementations remain opaque. */
export function mapperOf(expression: Expression): Mapper | undefined {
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
export function mapperReturn(fn: Mapper | undefined): Expression | undefined {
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
export function parametersOf(fn: {
  readonly parameters: readonly ParameterDeclaration[];
}): readonly ParameterDeclaration[] {
  const parameters = fn.parameters;
  const [first, ...rest] = parameters;
  return first !== undefined && isIdentifier(first.name) && first.name.text === 'this'
    ? rest
    : parameters;
}

/** A source callback parameter has an actual declaration before it can denote the selected input. */
export function inputReturn(fn: Mapper, returned: Expression): boolean {
  const first = parametersOf(fn)[0];
  const value = unwrapped(returned);
  return first !== undefined && isIdentifier(value) && frameDeclarationOf(value) === first;
}
