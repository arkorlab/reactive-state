import {
  type Expression,
  type GetAccessorDeclaration,
  type Identifier,
  type ObjectLiteralExpression,
  isAsExpression,
  isExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isSatisfiesExpression,
  isSpreadAssignment,
  isTypeAssertion,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { answersOf } from './kept-code.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { memberName } from './write-member-names.ts';

/** Written this-member settlements retain the original object member candidates. */
export function objectThisInputs(
  owner: ObjectLiteralExpression,
  answer: Expression,
): readonly Expression[] {
  const binding = objectBinding(owner) ?? owner;
  const pending: Expression[] = [answer];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    const selected = membersOff(value, []);
    if (selected.of.kind !== SyntaxKind.ThisKeyword || selected.keys.length === 0) continue;
    const candidates = [
      ...receiverSources(binding, selected.keys).filter((each) => isExpression(each)),
      ...objectGetterInputs(owner, selected.keys),
    ];
    found.push(...candidates);
    pending.push(...candidates);
  }
  return found;
}

/** Written object wrappers retain the same outer binding and its possible member writes. */
export function objectBinding(owner: ObjectLiteralExpression): Identifier | undefined {
  let parent = owner.parent;
  while (
    isParenthesizedExpression(parent) ||
    isAsExpression(parent) ||
    isSatisfiesExpression(parent) ||
    isNonNullExpression(parent) ||
    isTypeAssertion(parent)
  )
    parent = parent.parent;
  return isVariableDeclaration(parent) && isIdentifier(parent.name) ? parent.name : undefined;
}

/** Selected getters on the object or a source-written spread may supply its field. */
function objectGetterInputs(
  owner: ObjectLiteralExpression,
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  const found: Expression[] = [];
  const pending: Expression[] = [owner];
  const seen = new Set<Expression>();
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) continue;
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    found.push(...objectGetterStep(value, keys, pending));
  }
  return found;
}

/** A getter source is either a written alias or an object with written spreads. */
function objectGetterStep(
  value: Expression,
  keys: readonly (string | undefined)[],
  pending: Expression[],
): readonly Expression[] {
  if (isIdentifier(value)) {
    const declared = frameDeclarationOf(value);
    if (
      declared !== undefined &&
      isVariableDeclaration(declared) &&
      declared.initializer !== undefined
    )
      pending.push(declared.initializer);
    for (const assigned of framedAssignedSources(value)) {
      const sources =
        assigned.keys.length === 0
          ? [assigned.value]
          : receiverSources(assigned.value, assigned.keys).filter((each) => isExpression(each));
      pending.push(...sources);
    }
    return [];
  }
  if (!isObjectLiteralExpression(value)) return [];
  return value.properties.flatMap((property) => {
    if (isSpreadAssignment(property)) pending.push(property.expression);
    return isGetAccessorDeclaration(property) ? getterInputs(property, keys) : [];
  });
}

/** A selected getter answer remains at the original selected member path. */
function getterInputs(
  property: GetAccessorDeclaration,
  keys: readonly (string | undefined)[],
): readonly Expression[] {
  const [name, ...rest] = keys;
  const key = memberName(property.name);
  if (name !== undefined && key !== undefined && name !== key) return [];
  return answersOf(property).flatMap((answer) => {
    return rest.length === 0
      ? [answer]
      : receiverSources(answer, rest).filter((each) => isExpression(each));
  });
}
