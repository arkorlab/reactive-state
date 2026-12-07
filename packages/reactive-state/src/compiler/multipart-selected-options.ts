import {
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassStaticBlockDeclaration,
  isComputedPropertyName,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isSourceFile,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedKeyNames } from './framed-keys.ts';
import { framedCallReturns } from './framed-values.ts';
import { declaredOf } from './multipart-formdata.ts';
import { selectedValues } from './multipart-held-paths.ts';

/**
 * The `body` of options a getter supplies, which the options' data does not show: what the data
 * of options shows of their body, overwritten by a later spread or not, is read as the compile
 * reads the options themselves (`multipart-bodies.ts`).
 */

/** Getter candidates follow whole options branches and helpers, never the old data-spread loop. */
export function selectedOptionBodies(
  node: Expression,
  seen: Set<Expression>,
): readonly Expression[] {
  const value = declaredOf(node, seen);
  if (seen.has(value)) return [];
  // One visited set for the whole walk: a value reached twice, by a diamond of conditionals or
  // aliases, adds its candidates once.
  seen.add(value);
  const alternatives = selectedValues(value);
  if (alternatives !== undefined) {
    return alternatives.flatMap((each) => selectedOptionBodies(each, seen));
  }
  if (isCallExpression(value)) {
    return (
      framedCallReturns(value, frameDeclarationOf, (answer) =>
        selectedOptionBodies(answer, seen),
      ) ?? []
    );
  }
  if (!isObjectLiteralExpression(value)) return [];
  const values: Expression[] = [];
  for (const selected of framedSelectedValues(node, ['body'], node)) {
    if (
      selected.keys.length === 0 &&
      returnedByGetter(selected.value) &&
      !keyedApart(selected.value)
    ) {
      values.push(selected.value);
    }
  }
  return values;
}

/** Whether `value` is within a getter's code: the nearest function around it is an accessor `get`. */
function returnedByGetter(value: Node): boolean {
  for (let at: Node = value.parent; !isSourceFile(at); at = at.parent) {
    if (isGetAccessorDeclaration(at)) {
      return true;
    }
    if (
      isArrowFunction(at) ||
      isFunctionExpression(at) ||
      isFunctionDeclaration(at) ||
      isMethodDeclaration(at) ||
      isConstructorDeclaration(at) ||
      isSetAccessorDeclaration(at) ||
      isClassStaticBlockDeclaration(at)
    ) {
      return false;
    }
  }
  return false;
}

/**
 * Whether a selected value is a field whose computed name is proven a key other than `body` where
 * the options are made: every key it may be known (`possibleKeys`), and none of them `body`.
 */
function keyedApart(value: Expression): boolean {
  const field = value.parent;
  if (
    !isPropertyAssignment(field) ||
    field.initializer !== value ||
    !isComputedPropertyName(field.name)
  ) {
    return false;
  }
  const keys = possibleKeys(field.name.expression);
  return keys !== undefined && !keys.includes('body');
}

/** How many keys a computed option name is read as at most, past which it may be any. */
const KEYS_READ = 64;

/**
 * The keys a computed option name may be where the options are made: as the shared readers read a
 * name (`framedKeyNames`) — a literal, or a name nothing writes again — or text added to text of
 * those. None where a part cannot be read so, or where they come to more than `KEYS_READ`.
 */
function possibleKeys(node: Expression): readonly string[] | undefined {
  const value = unwrapped(node);
  if (!isBinaryExpression(value) || value.operatorToken.kind !== SyntaxKind.PlusToken) {
    return framedKeyNames(value);
  }
  const left = possibleKeys(value.left);
  const right = possibleKeys(value.right);
  if (left === undefined || right === undefined || left.length * right.length > KEYS_READ) {
    return undefined;
  }
  return left.flatMap((head) => right.map((tail) => head + tail));
}
