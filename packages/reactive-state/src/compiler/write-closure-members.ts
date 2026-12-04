import {
  type Expression,
  type Identifier,
  isBinaryExpression,
  isParenthesizedExpression,
  SyntaxKind,
  type MethodDeclaration,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedAssignmentSites } from './framed-assignment-index.ts';
import { assignmentPatternSources } from './framed-assignment-patterns.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import type { Held } from './framed-held-members.ts';
import { definiteBefore } from './framed-map-order.ts';
import { alternativesOf } from './framed-mutator-getters.ts';
import { constantOrigin } from './framed-sources.ts';

export const MAX_CLOSURE_TARGETS = 128;
export type ClosureCreation =
  | Expression
  | { readonly method: MethodDeclaration }
  | { readonly holder: Expression | null };

/** Read the factory that supplied a member at the original property access, including a saved read. */
export function memberCreations(at: Expression): readonly ClosureCreation[] | undefined {
  const member = writtenPath(at, []);
  if (member === undefined || member.keys.length === 0) return undefined;
  return projectedCreations([member], at);
}

/** Include the written path of a destructuring source such as `const { read } = copy.group`. */
function writtenPath(at: Expression, rest: readonly string[]): Held | undefined {
  let value = unwrapped(at);
  const keys: string[] = [];
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key === undefined) return undefined;
    keys.push(key);
    value = unwrapped(value.expression);
  }
  return { value, keys: [...keys.toReversed(), ...rest] };
}

/** The extraction copies the callback, and a later definite assignment to its binding replaces it. */
export function destructuredCreations(
  entries: readonly Held[],
  name: Identifier,
): readonly ClosureCreation[] | undefined {
  const binding = frameDeclarationOf(name);
  if (binding === undefined) return projectedCreations(entries);
  const owner = executionOwner(name);
  let latest = -1;
  for (const site of framedAssignmentSites(name.getSourceFile(), binding)) {
    if (!isBinaryExpression(site) || site.operatorToken.kind !== SyntaxKind.EqualsToken) continue;
    let statement: Expression = site;
    while (isParenthesizedExpression(statement.parent)) statement = statement.parent;
    if (
      definiteBefore(statement, name, owner) &&
      assignmentPatternSources(site.left, site.right, name, binding).length > 0
    )
      latest = Math.max(latest, site.pos);
  }
  return projectedCreations(
    entries.filter(({ value }) => value.pos >= latest || executionOwner(value) !== owner),
  );
}

/** Each keyed source keeps the read point that copied its member along every possible branch. */
function projectedCreations(
  entries: readonly Held[],
  point?: Expression,
): readonly ClosureCreation[] | undefined {
  const pending = entries.map((entry) => {
    const selection = entry.keys.length === 0 ? entry : writtenPath(entry.value, entry.keys);
    return { ...(selection ?? entry), point: point ?? entry.value };
  });
  const seen = new Map<Expression, Set<string>>();
  const values = new Set<Expression>();
  const unread = new Set<Expression>();
  const methods = new Set<MethodDeclaration>();
  let visits = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const path = JSON.stringify([item.point.pos, item.point.end, ...item.keys]);
    const paths = seen.get(item.value) ?? new Set<string>();
    if (paths.has(path)) continue;
    seen.set(item.value, paths.add(path));
    const selected = framedSelectedValues(item.value, item.keys, item.point, methods);
    if (visits + selected.length + methods.size > MAX_CLOSURE_TARGETS) return [{ holder: null }];
    visits += selected.length;
    for (const entry of selected)
      projectEntry({ ...entry, point: item.point }, pending, values, unread);
  }
  const known = [...values];
  if (known.every((value) => !isCallExpression(value) && alternativesOf(value) === undefined))
    return undefined;
  return [
    ...known,
    ...[...methods].map((method) => ({ method })),
    ...[...unread].map((holder) => ({ holder })),
  ];
}

interface ClosureSelection extends Held {
  readonly point: Expression;
}

function projectEntry(
  entry: ClosureSelection,
  pending: ClosureSelection[],
  values: Set<Expression>,
  unread: Set<Expression>,
): void {
  let value = constantOrigin(entry.value) ?? unwrapped(entry.value);
  while (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken)
    value = constantOrigin(value.right) ?? unwrapped(value.right);
  if (entry.keys.length === 0) {
    values.add(value);
    return;
  }
  const branches = alternativesOf(value);
  if (branches === undefined) unread.add(value);
  else for (const branch of branches) pending.push({ ...entry, value: branch });
}
