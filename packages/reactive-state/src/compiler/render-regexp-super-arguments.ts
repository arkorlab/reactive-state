import {
  type CallExpression,
  type ConstructorDeclaration,
  type Expression,
  type NewExpression,
  type Node,
  SyntaxKind,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isExpressionWithTypeArguments,
  isNewExpression,
  isSetAccessorDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { accessorExecutionPrefix } from './array-accessor-execution.ts';
import { framedPossibleBranch } from './framed-branches.ts';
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
  const frames = candidates.flatMap((candidate) => constructorFrames(candidate));
  for (const frame of frames) {
    budget.visits += 1;
    if (budget.visits > LIMIT) return undefined;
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

/** Each reachable super call keeps its source arguments and lexical constructor. */
function constructorFrames(value: Node): readonly SuperFrame[] {
  if (
    !isConstructorDeclaration(value) ||
    value.body === undefined ||
    callableAnswers(value).length > 0
  )
    return [];
  const owner = value.parent;
  if (!isClassDeclaration(owner) && !isClassExpression(owner)) return [];
  const heritage = owner.heritageClauses?.find(
    (clause) => clause.token === SyntaxKind.ExtendsKeyword,
  );
  const parent = heritage?.types[0];
  if (parent === undefined || !isExpressionWithTypeArguments(parent)) return [];
  const found: SuperFrame[] = [];
  const pending: Node[] = [value.body];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node) && node.expression.kind === SyntaxKind.SuperKeyword)
      found.push({ ctor: value, call: node, parent: parent.expression });
    if (isAnswering(node) || isConstructorDeclaration(node) || isSetAccessorDeclaration(node))
      continue;
    const prefix = accessorExecutionPrefix(node);
    if (prefix !== undefined) {
      pending.push(...prefix);
      continue;
    }
    node.forEachChild((child) => {
      if (framedPossibleBranch(child)) pending.push(child);
    });
  }
  return found;
}

/** The source-written base answers and arguments it receives in this call frame. */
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
