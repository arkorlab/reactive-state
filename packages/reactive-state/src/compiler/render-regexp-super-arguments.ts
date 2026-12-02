import {
  type CallExpression,
  type ClassDeclaration,
  type ClassExpression,
  type ConstructorDeclaration,
  type Expression,
  type NewExpression,
  type Node,
  SyntaxKind,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isNewExpression,
} from 'typescript/ast';

import { regexpConstructionCallables } from './render-regexp-construction-callables.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';
import { callableAnswers } from './write-call-returns.ts';
import { returnedArguments, returnedConstructionArguments } from './write-return-arguments.ts';

const LIMIT = 2048;
interface SuperFrame {
  readonly ctor: ConstructorDeclaration;
  readonly call: CallExpression;
  readonly parent: Expression;
}

interface Query {
  readonly outer: NewExpression | CallExpression;
  readonly given: readonly Expression[];
  readonly keys: readonly string[];
}
interface Link {
  readonly frame: SuperFrame;
  readonly query: Query;
}
interface Work {
  readonly target: Expression;
  readonly query: Query;
  readonly links: readonly Link[];
}
interface Batch {
  readonly values: readonly RegexpSelection[];
  readonly nested: boolean;
}

/** Actual source-written super arguments retain their original child-constructor frame. */
export function regexpSuperArguments(
  target: Expression,
  outer: NewExpression | CallExpression,
  given: readonly Expression[],
  keys: readonly string[],
): readonly RegexpSelection[] | undefined {
  const pending: Work[] = [{ target, query: { outer, given, keys }, links: [] }];
  const found: RegexpSelection[] = [];
  const budget = { visits: 0 };
  for (let work = pending.pop(); work !== undefined; work = pending.pop()) {
    const batch = walkOne(work, budget);
    if (batch === undefined) return undefined;
    found.push(...batch.values);
    pending.push(...batch.pending);
    if (found.length > LIMIT || pending.length > LIMIT) return undefined;
  }
  return found;
}

/** A single work item expands source-known constructor frames at bounded cost. */
function walkOne(
  work: Work,
  budget: { visits: number },
): { values: RegexpSelection[]; pending: Work[] } | undefined {
  const candidates = regexpConstructionCallables(work.target);
  if (candidates === undefined) return undefined;
  const values: RegexpSelection[] = [];
  const pending: Work[] = [];
  for (const constructor of candidates) {
    budget.visits += 1;
    if (budget.visits > LIMIT) return undefined;
    const frame = constructorFrame(constructor);
    if (frame === undefined) continue;
    if (work.links.some((link) => link.frame.ctor === frame.ctor)) return undefined;
    const batch = frameAnswers(frame, work.query);
    if (batch === undefined) return undefined;
    const projected = projectLinks(batch.values, work.links);
    if (projected === undefined) return undefined;
    values.push(...projected);
    if (values.length > LIMIT) return undefined;
    pending.push(...nestedWork(batch, frame, work));
  }
  return { values, pending };
}

/** A nested constructor keeps each original enclosing call frame. */
function nestedWork(batch: Batch, frame: SuperFrame, work: Work): readonly Work[] {
  if (!batch.nested) return [];
  return [
    {
      target: frame.parent,
      query: { outer: frame.call, given: frame.call.arguments, keys: work.query.keys },
      links: [...work.links, { frame, query: work.query }],
    },
  ];
}

/** Constructor declarations retain their original lexical class. */
function constructorFrame(value: Node): SuperFrame | undefined {
  if (!isConstructorDeclaration(value)) return undefined;
  const candidate = value.parent;
  return isClassDeclaration(candidate) || isClassExpression(candidate)
    ? superFrame(candidate)
    : undefined;
}

/** Each base answer retains its own lexical node and possible formal projection. */
function frameAnswers(frame: SuperFrame, query: Query): Batch | undefined {
  const bases = regexpConstructionCallables(frame.parent);
  if (bases === undefined) return undefined;
  const found: RegexpSelection[] = [];
  for (const base of bases) {
    const answers = callableAnswers(base);
    for (const answer of answers) {
      found.push({ value: answer, keys: query.keys });
      const values = returnedArguments(
        base,
        answer,
        { call: frame.call, borrowed: false },
        { path: query.keys },
      );
      for (const value of values) {
        if (value.contained === true) continue;
        const path = [...value.path, ...query.keys.slice(value.consumed ?? 0)];
        found.push(...projectChild(frame, value.value, path, query));
        if (found.length > LIMIT) return undefined;
      }
    }
  }
  return { values: found, nested: bases.some((base) => isConstructorDeclaration(base)) };
}

/** Each nested answer is projected back through its original enclosing constructor frames. */
function projectLinks(
  values: readonly RegexpSelection[],
  links: readonly Link[],
): readonly RegexpSelection[] | undefined {
  let result = [...values];
  for (const link of links.toReversed()) {
    const next: RegexpSelection[] = [];
    for (const each of result) {
      if (each.keys.includes(undefined)) return undefined;
      next.push(
        ...projectChild(link.frame, each.value, each.keys as readonly string[], link.query),
      );
      if (next.length > LIMIT) return undefined;
    }
    result = next;
  }
  return result;
}

/** Project a child formal through its real construction without changing the original source. */
function projectChild(
  frame: SuperFrame,
  value: Expression,
  path: readonly string[],
  query: Query,
): readonly RegexpSelection[] {
  const { outer, given } = query;
  const projected = isNewExpression(outer)
    ? returnedConstructionArguments(frame.ctor, value, outer, { path, elements: false })
    : returnedArguments(frame.ctor, value, { call: outer, borrowed: false, given }, { path });
  if (projected.length === 0) return [{ value, keys: path }];
  return projected.flatMap((input) => {
    return input.contained === true
      ? []
      : [{ value: input.value, keys: [...input.path, ...path.slice(input.consumed ?? 0)] }];
  });
}

/** A written direct super call without a later value return preserves the constructed receiver. */
function superFrame(candidate: ClassDeclaration | ClassExpression): SuperFrame | undefined {
  const ctor = candidate.members.find(isConstructorDeclaration);
  if (ctor?.body === undefined || callableAnswers(ctor).length > 0) return undefined;
  const statement = ctor.body.statements.find((each) => {
    return (
      isExpressionStatement(each) &&
      isCallExpression(each.expression) &&
      each.expression.expression.kind === SyntaxKind.SuperKeyword
    );
  });
  if (
    statement === undefined ||
    !isExpressionStatement(statement) ||
    !isCallExpression(statement.expression)
  )
    return undefined;
  const heritage = candidate.heritageClauses?.find(
    (clause) => clause.token === SyntaxKind.ExtendsKeyword,
  );
  const parent = heritage?.types[0];
  return parent !== undefined && isExpressionWithTypeArguments(parent)
    ? { ctor, call: statement.expression, parent: parent.expression }
    : undefined;
}
