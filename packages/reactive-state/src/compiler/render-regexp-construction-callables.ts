import {
  type ClassDeclaration,
  type ClassExpression,
  type Expression,
  type Node,
  SyntaxKind,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
} from 'typescript/ast';

import { candidatesOf } from './class-candidates.ts';
import { functionSources } from './cross-functions.ts';

const LIMIT = 2048;

/** Implicit derived constructors forward the original arguments to their source-known base. */
export function regexpConstructionCallables(value: Expression): readonly Node[] | undefined {
  const pending = [value];
  const seen = new Set<Node>();
  const classes = new Set<Node>();
  const found = new Set<Node>();
  const budget = { count: 0 };
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    if (seen.has(source)) continue;
    seen.add(source);
    budget.count += 1;
    if (budget.count > LIMIT) return undefined;
    for (const fn of sourceFunctions(source)) found.add(fn);
    if (!visitCandidates(source, { seen: classes, found, pending, budget })) return undefined;
    if (found.size > LIMIT) return undefined;
  }
  return [...found];
}

/** Source-known class candidates share the same finite walk budget. */
function visitCandidates(
  source: Expression,
  state: { seen: Set<Node>; found: Set<Node>; pending: Expression[]; budget: { count: number } },
): boolean {
  const candidates = candidatesOf(source);
  if (candidates.unresolved) return false;
  for (const candidate of candidates.values) {
    state.budget.count += 1;
    if (state.budget.count > LIMIT) return false;
    if (!isClassDeclaration(candidate) && !isClassExpression(candidate)) continue;
    if (state.seen.has(candidate)) continue;
    state.seen.add(candidate);
    visitClass(candidate, state.found, state.pending);
  }
  return true;
}

/** Functions that can be called as constructors retain their own source bodies. */
function sourceFunctions(value: Expression): readonly Node[] {
  return functionSources(value).functions.filter((fn) => {
    return (
      (isFunctionDeclaration(fn) || isFunctionExpression(fn)) &&
      fn.body !== undefined &&
      fn.asteriskToken === undefined &&
      fn.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) !== true
    );
  });
}

/** An explicit constructor ends implicit forwarding; otherwise follow the original extends value. */
function visitClass(
  candidate: ClassDeclaration | ClassExpression,
  found: Set<Node>,
  pending: Expression[],
): void {
  const constructors = candidate.members.filter(
    (member) => isConstructorDeclaration(member) && member.body !== undefined,
  );
  if (constructors.length > 0) {
    for (const constructor of constructors) found.add(constructor);
    return;
  }
  const clauses = candidate.heritageClauses;
  if (clauses === undefined) return;
  for (const clause of clauses) {
    if (clause.token !== SyntaxKind.ExtendsKeyword) continue;
    for (const type of clause.types) {
      if (isExpressionWithTypeArguments(type)) pending.push(type.expression);
    }
  }
}
