import {
  type Expression,
  type CallExpression,
  type ObjectLiteralExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { constructedThisInputs } from './event-class-thenables.ts';
import { objectThisInputs } from './event-promise-executors.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { callableAnswers } from './write-call-returns.ts';
import type { Keys } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';
import { returnedArguments } from './write-return-arguments.ts';

/** Written this members and called this methods inside a thenable retain its original fields. */
export function thenableThisSources(value: Expression): readonly Expression[] {
  const source = unwrapped(value);
  const selected = membersOff(isCallExpression(source) ? source.expression : source, []);
  if (selected.of.kind !== SyntaxKind.ThisKeyword) return [];
  const owner = thenableOwner(value);
  if (owner !== undefined) return thisSources(owner, source);
  return constructedThisSources(value, source);
}

/** Class then methods retain possible fields of their own written class and bases. */
function constructedThisSources(value: Expression, source: Expression): readonly Expression[] {
  for (let node = value.parent; !isSourceFile(node); node = node.parent) {
    if (!isMethodDeclaration(node) && !isGetAccessorDeclaration(node)) continue;
    if (!isClassDeclaration(node.parent) && !isClassExpression(node.parent)) continue;
    const key = memberName(node.name);
    if (key === undefined || key === 'then') return constructedThisInputs(node.parent, source);
  }
  return [];
}

/** The nearest written then member supplies the receiver of a source call. */
function thenableOwner(value: Expression): ObjectLiteralExpression | undefined {
  for (let node = value.parent; !isSourceFile(node); node = node.parent) {
    if (
      !isMethodDeclaration(node) &&
      !isGetAccessorDeclaration(node) &&
      !isPropertyAssignment(node)
    )
      continue;
    if (!isObjectLiteralExpression(node.parent)) continue;
    const key = memberName(node.name);
    if (key === undefined || key === 'then') return node.parent;
  }
  return undefined;
}

/** Follow only finite source-written this method returns and their actual argument origins. */
function thisSources(owner: ObjectLiteralExpression, input: Expression): readonly Expression[] {
  const pending = [input];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    found.push(...objectThisInputs(owner, value));
    if (!isCallExpression(value)) continue;
    const selected = membersOff(value.expression, []);
    if (selected.of.kind !== SyntaxKind.ThisKeyword) continue;
    appendMethodAnswers(owner, value, selected.keys, { pending, found });
  }
  return found;
}

/** A written method call retains source answers and their original argument selections. */
function appendMethodAnswers(
  owner: ObjectLiteralExpression,
  value: CallExpression,
  keys: Keys,
  state: { readonly pending: Expression[]; readonly found: Expression[] },
): void {
  const { pending, found } = state;
  for (const fn of functionSources(owner, keys).functions) {
    for (const answer of callableAnswers(fn, true)) {
      pending.push(answer);
      const argumentsFound = returnedArguments(fn, answer, { call: value, borrowed: false });
      for (const each of argumentsFound) {
        if (each.path.length === 0) found.push(each.value);
        else found.push(...receiverSources(each.value, each.path).filter(isExpression));
      }
    }
  }
}
