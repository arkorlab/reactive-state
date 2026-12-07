import {
  type ArrayLiteralExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type Given, memberName } from './write-declarations.ts';

/** A member target and the source selections and written defaults the pattern assigns it. */
interface Target {
  readonly target: Expression;
  readonly values: readonly Given[];
}

interface PendingTarget extends Target {
  readonly arrayRest?: true;
}

/** The selected member of each possible source; an unknown key keeps that source conservative. */
function selected(values: readonly Given[], key: string | undefined): readonly Given[] {
  return values.map((given) => {
    const keys = [...given.keys, key];
    return { ...given, keys };
  });
}

/** Named object entries select a member; a rest copy retains its source members whole. */
function objectTargets(
  object: ObjectLiteralExpression,
  values: readonly Given[],
  arrayRest: boolean,
): readonly Target[] {
  return object.properties.flatMap((property): readonly Target[] => {
    if (isPropertyAssignment(property)) {
      return [
        {
          target: property.initializer,
          values: selected(values, arrayRest ? undefined : memberName(property.name)),
        },
      ];
    }
    if (isShorthandPropertyAssignment(property) && isIdentifier(property.name)) {
      const { name, objectAssignmentInitializer: fallback } = property;
      const given = selected(values, arrayRest ? undefined : name.text);
      return [
        {
          target: name,
          values: fallback === undefined ? given : [...given, { value: fallback, keys: [] }],
        },
      ];
    }
    return isSpreadAssignment(property) ? [{ target: property.expression, values }] : [];
  });
}

/** Array positions select an element; a nested rest selection has an unknown source position. */
function arrayTargets(
  array: ArrayLiteralExpression,
  values: readonly Given[],
  arrayRest: boolean,
): readonly PendingTarget[] {
  return array.elements.flatMap((element, index): readonly PendingTarget[] => {
    if (isOmittedExpression(element)) return [];
    if (isSpreadElement(element)) return [{ target: element.expression, values, arrayRest: true }];
    return [{ target: element, values: selected(values, arrayRest ? undefined : String(index)) }];
  });
}

/** Each target's selected sources and defaults in assignment order. */
export function memberPatternTargets(target: Expression, value: Expression): readonly Target[] {
  const pending: PendingTarget[] = [{ target, values: [{ value, keys: [] }] }];
  const found: Target[] = [];
  for (let work = pending.pop(); work !== undefined; work = pending.pop()) {
    const at = unwrapped(work.target);
    if (isBinaryExpression(at) && at.operatorToken.kind === SyntaxKind.EqualsToken) {
      pending.push({
        ...work,
        target: at.left,
        values: [...work.values, { value: at.right, keys: [] }],
      });
    } else if (isObjectLiteralExpression(at)) {
      pending.push(...objectTargets(at, work.values, work.arrayRest === true));
    } else if (isArrayLiteralExpression(at)) {
      pending.push(...arrayTargets(at, work.values, work.arrayRest === true));
    } else found.push({ target: at, values: work.values });
  }
  return found.toReversed();
}
