import {
  type ArrayLiteralExpression,
  type Expression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { declaringOf } from './write-declarations.ts';

/** A literal array element, with the path still read off what it holds. */
interface ArrayOrigin {
  readonly value: Expression;
  readonly path: readonly string[];
  readonly consumed: 0 | 1;
}

const FIXED_ARRAYS = new WeakMap<ArrayLiteralExpression, boolean>();

/** Whether a literal array's lexical receiver has no use that may change or expose its slots. */
export function fixedElements(array: ArrayLiteralExpression): boolean {
  const kept = FIXED_ARRAYS.get(array);
  if (kept !== undefined) return kept;
  const declaration = array.parent;
  if (!isVariableDeclaration(declaration) || !isIdentifier(declaration.name)) return false;
  const statement = declaration.parent.parent as Node & { readonly modifiers?: readonly Node[] };
  if (statement.modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true)
    return false;
  const pending: Node[] = [array.getSourceFile()];
  let fixed = true;
  for (let node = pending.pop(); node !== undefined && fixed; node = pending.pop()) {
    if (
      isIdentifier(node) &&
      node !== declaration.name &&
      node.text === declaration.name.text &&
      declaringOf(node)?.variable === declaration
    ) {
      const access = node.parent;
      const parent = access.parent;
      // Only a selected value used as another member's receiver proves the shell unexposed.
      fixed =
        isElementAccessExpression(access) &&
        access.expression === node &&
        (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
        parent.expression === access;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  FIXED_ARRAYS.set(array, fixed);
  return fixed;
}

/** The selected fixed element, or every possible element when positions are unproven. */
export function arrayOrigins(
  array: ArrayLiteralExpression,
  path: readonly string[],
): readonly ArrayOrigin[] {
  const [key, ...rest] = path;
  if (
    key !== undefined &&
    /^(?:0|[1-9]\d*)$/u.test(key) &&
    !array.elements.some((element) => isSpreadElement(element)) &&
    fixedElements(array)
  ) {
    const value = array.elements[Number(key)];
    return value === undefined ? [] : [{ path: rest, value, consumed: 1 }];
  }
  return array.elements.flatMap((element): readonly ArrayOrigin[] => {
    if (!isSpreadElement(element)) return [{ path: rest, value: element, consumed: 1 }];
    const whole: ArrayOrigin = { path: [], value: element.expression, consumed: 0 };
    return key !== undefined && /^(?:0|[1-9]\d*)$/u.test(key) && rest.length > 0
      ? [whole, { path: rest, value: element.expression, consumed: 0 }]
      : [whole];
  });
}
