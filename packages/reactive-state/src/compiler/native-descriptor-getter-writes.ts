import {
  type Expression,
  isBinaryExpression,
  isConditionalExpression,
  isMethodDeclaration,
  type MethodDeclaration,
} from 'typescript/ast';

import { answersLater, returnedBy } from './answers.ts';
import { framedWrittenFunctions } from './framed-at-methods.ts';
import { framedDescriptorFields } from './framed-created-values.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import type { ExpressionSelection } from './native-proto-selections.ts';
import { isPrimitiveNonObjectLeaf } from './primitive-assign-sources.ts';

/** A getter with no source-known return can supply a value from the caller's frame. */
export interface MemberWriteSelection extends ExpressionSelection {
  readonly unreadGetter?: true;
}

/** A property read invokes the installed getter before reading the rest of its property path. */
export function descriptorGetterSelections(
  entries: readonly ExpressionSelection[],
  tail: ExpressionSelection['keys'],
): readonly MemberWriteSelection[] {
  const results: MemberWriteSelection[] = [];
  const answers = new Set<Expression>();
  for (const entry of entries) {
    for (const descriptor of descriptorsOf(entry)) {
      const { value, keys } = descriptor;
      const fields =
        keys.length === 0 ? framedDescriptorFields(constantOrigin(value) ?? value) : undefined;
      if (fields === undefined) {
        results.push({ value, keys: [...keys, 'get', undefined, ...tail], unreadGetter: true });
        continue;
      }
      const getter = fields.get('get');
      if (getter !== undefined && !fields.has('value') && !getterAnswers(getter, answers))
        results.push({ value, keys: ['get', undefined, ...tail], unreadGetter: true });
    }
  }
  return [...results, ...[...answers].map((value) => ({ value, keys: tail }))];
}

/** Keep the returns of readable branches even if another branch supplies an opaque getter. */
function getterAnswers(getter: Expression | MethodDeclaration, answers: Set<Expression>): boolean {
  const pending = [getter];
  const seen = new Set<Expression | MethodDeclaration>();
  let known = true;
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const value = isMethodDeclaration(entry) ? entry : (constantOrigin(entry) ?? entry);
    if (seen.has(value)) continue;
    seen.add(value);
    const branches =
      isConditionalExpression(value) || isBinaryExpression(value)
        ? framedSourceValues(value)
        : undefined;
    if (branches !== undefined) {
      pending.push(...branches);
      continue;
    }
    if (!collectGetterAnswers(value, answers)) known = false;
  }
  return known;
}

function collectGetterAnswers(
  value: Expression | MethodDeclaration,
  answers: Set<Expression>,
): boolean {
  if (!isMethodDeclaration(value) && isPrimitiveNonObjectLeaf(value)) return true;
  const functions = framedWrittenFunctions(value);
  if (functions === undefined) return false;
  for (const fn of functions) {
    if (answersLater(fn)) continue;
    for (const answer of returnedBy(fn)) answers.add(answer);
  }
  return true;
}

/** Keep any remaining keys when a plural definition's matching descriptor cannot be read. */
function descriptorsOf(entry: ExpressionSelection): readonly ExpressionSelection[] {
  let sources: ExpressionSelection[] = [{ value: entry.value, keys: [] }];
  for (const key of entry.keys) {
    const next: ExpressionSelection[] = [];
    for (const { value, keys } of sources) {
      if (keys.length > 0) next.push({ value, keys: [...keys, key] });
      else
        next.push(
          ...(key === undefined
            ? framedSelectedMembers(value, [], entry.value)
            : framedSelectedValues(value, [key], entry.value)),
        );
    }
    sources = next;
  }
  return sources;
}
