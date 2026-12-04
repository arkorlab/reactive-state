import {
  type ArrayLiteralExpression,
  type Expression,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isIdentifier,
  isOmittedExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { declaringOf } from './write-declarations.ts';

/** A literal array element, with the path still read off what it holds. */
interface ArrayOrigin {
  readonly value: Expression;
  readonly path: readonly string[];
  readonly consumed: 0 | 1;
}

const EXPOSED_ARRAYS = new WeakMap<SourceFile, ReadonlySet<ArrayLiteralExpression>>();

/** Whether a literal array's lexical receiver has no use that may change or expose its slots. */
export function fixedElements(array: ArrayLiteralExpression): boolean {
  const declaration = array.parent;
  if (!isVariableDeclaration(declaration) || !isIdentifier(declaration.name)) return false;
  const statement = declaration.parent.parent as Node & { readonly modifiers?: readonly Node[] };
  if (statement.modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true)
    return false;
  return !exposedArrays(array.getSourceFile()).has(array);
}

/** A selected value used as another member's receiver does not expose the array. */
function keepsSlots(node: Node): boolean {
  const access = node.parent;
  if (!isElementAccessExpression(access) || access.expression !== node) return false;
  const parent = access.parent;
  return (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === access
  );
}

/** Finds exposed arrays for all lexical receivers in one pass over their file. */
function exposedArrays(file: SourceFile): ReadonlySet<ArrayLiteralExpression> {
  const cached = EXPOSED_ARRAYS.get(file);
  if (cached !== undefined) return cached;
  const exposed = new Set<ArrayLiteralExpression>();
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isIdentifier(node) && !keepsSlots(node)) {
      const declaration = declaringOf(node)?.variable;
      const initializer = declaration?.initializer;
      if (
        initializer !== undefined &&
        declaration?.name !== node &&
        isArrayLiteralExpression(initializer)
      )
        exposed.add(initializer);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  EXPOSED_ARRAYS.set(file, exposed);
  return exposed;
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
    return value === undefined || isOmittedExpression(value)
      ? []
      : [{ path: rest, value, consumed: 1 }];
  }
  return array.elements.flatMap((element): readonly ArrayOrigin[] => {
    if (isOmittedExpression(element)) return [];
    if (!isSpreadElement(element)) return [{ path: rest, value: element, consumed: 1 }];
    const whole: ArrayOrigin = { path: [], value: element.expression, consumed: 0 };
    return key !== undefined && /^(?:0|[1-9]\d*)$/u.test(key) && rest.length > 0
      ? [whole, { path: rest, value: element.expression, consumed: 0 }]
      : [whole];
  });
}
