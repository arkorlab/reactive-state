import {
  type ClassDeclaration,
  type ClassExpression,
  type ConstructorDeclaration,
  type Expression,
  type Node,
  SyntaxKind,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isExpressionStatement,
  isExpressionWithTypeArguments,
} from 'typescript/ast';

import { regexpConstructionCallables } from './render-regexp-construction-callables.ts';
import { callableAnswers } from './write-call-returns.ts';

const LIMIT = 2048;

/** A direct parameterless super call preserves written base returns if the child does not override. */
export function regexpExplicitSuperAnswers(target: Expression): readonly Expression[] | undefined {
  const found: Expression[] = [];
  const candidates = regexpConstructionCallables(target);
  if (candidates === undefined || candidates.length > LIMIT) return undefined;
  for (const entry of candidates) {
    const candidate = constructorClass(entry);
    if (candidate === undefined) continue;
    const parent = forwardedBase(candidate);
    if (parent === undefined) continue;
    const constructors = regexpConstructionCallables(parent);
    if (constructors === undefined) return undefined;
    for (const constructor of constructors) {
      found.push(...callableAnswers(constructor));
      if (found.length > LIMIT) return undefined;
    }
  }
  return found;
}

/** Constructor nodes retain the original lexical class owning them. */
function constructorClass(value: Node): ClassDeclaration | ClassExpression | undefined {
  if (!isConstructorDeclaration(value)) return undefined;
  const parent = value.parent;
  return isClassDeclaration(parent) || isClassExpression(parent) ? parent : undefined;
}

/** A direct super() and no value returns keep the constructed receiver. */
function forwardedBase(candidate: ClassDeclaration | ClassExpression): Expression | undefined {
  const ctor = candidate.members.find(
    (member): member is ConstructorDeclaration =>
      isConstructorDeclaration(member) && member.body !== undefined,
  );
  if (ctor?.body === undefined || callableAnswers(ctor).length > 0) return undefined;
  if (!callsSuperWithoutArguments(ctor)) return undefined;
  const heritage = candidate.heritageClauses?.find(
    (clause) => clause.token === SyntaxKind.ExtendsKeyword,
  );
  const parent = heritage?.types[0];
  return parent !== undefined && isExpressionWithTypeArguments(parent)
    ? parent.expression
    : undefined;
}

/** Only a source-written top-level zero-argument super call has this exact forwarding frame. */
function callsSuperWithoutArguments(ctor: ConstructorDeclaration): boolean {
  return (
    ctor.body?.statements.some((statement) => {
      if (!isExpressionStatement(statement) || !isCallExpression(statement.expression))
        return false;
      const call = statement.expression;
      return call.expression.kind === SyntaxKind.SuperKeyword && call.arguments.length === 0;
    }) === true
  );
}
