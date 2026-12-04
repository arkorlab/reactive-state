import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import {
  framedQuietData,
  framedQuietPrimitive,
  framedQuietSource,
  framedWrittenSource,
} from './framed-native-evaluation.ts';
import { framedQuietOwnerPrefix } from './framed-native-prefix.ts';
import { framedNativeConstructor } from './framed-sources.ts';

/** Known text sources retain native iteration by Unicode code point, including the results of trimming literal text. */
export function literalMapperText(expression: Expression): string | undefined {
  const value = framedQuietSource(expression, false);
  if (value === undefined) return undefined;
  if (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value)) return value.text;
  if (!isCallExpression(value) || value.arguments.length > 0) return undefined;
  const member = unwrapped(value.expression);
  if (!isPropertyAccessExpression(member)) return undefined;
  const source = framedQuietSource(member.expression, false);
  if (
    source === undefined ||
    (!isStringLiteral(source) && !isNoSubstitutionTemplateLiteral(source))
  )
    return undefined;
  switch (member.name.text) {
    case 'trim': {
      return source.text.trim();
    }
    case 'trimStart': {
      return source.text.trimStart();
    }
    case 'trimEnd': {
      return source.text.trimEnd();
    }
    default: {
      return undefined;
    }
  }
}

/** Earlier app calls can replace Error fields. Direct assignments to the tracked data are read at the observation. */
export function spreadMapperPrefix(
  call: CallExpression,
  point: Node,
  natives: ReadonlySet<string>,
): boolean {
  const quiet = (consumer: Expression): boolean => {
    return framedQuietOwnerPrefix(consumer, {
      primitive: (value) => {
        return (
          framedQuietPrimitive(value) ||
          (isBinaryExpression(value) &&
            value.operatorToken.kind === SyntaxKind.EqualsToken &&
            ownDataSlot(value.left))
        );
      },
      value: (value) => framedNativeConstructor(value, natives) || ownDataSlot(value),
      call: (prior) => prior === call || literalMapperText(prior) !== undefined,
      construct: (prior) => {
        return (
          framedNativeConstructor(prior.expression, natives) &&
          (prior.arguments ?? []).every((arg) => framedQuietData(arg))
        );
      },
      spread: (input) => {
        const value = framedWrittenSource(input);
        return (
          value !== undefined &&
          (isArrayLiteralExpression(value) || literalMapperText(value) !== undefined)
        );
      },
    });
  };
  return quiet(call) && (!isExpression(point) || quiet(point));
}

function ownDataSlot(value: Expression): boolean {
  const member = unwrapped(value);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const source = framedWrittenSource(member.expression);
  const key = frameMemberName(member);
  if (source === undefined || key === undefined) return false;
  if (isArrayLiteralExpression(source)) {
    if (!/^(?:0|[1-9]\d*)$/u.test(key) || source.elements.some((item) => isSpreadElement(item)))
      return false;
    const entry = source.elements[Number(key)];
    return entry !== undefined && !isOmittedExpression(entry);
  }
  if (!isObjectLiteralExpression(source)) return false;
  for (const property of source.properties.toReversed()) {
    if (isSpreadAssignment(property)) return false;
    const name = writtenArrayKey(property.name);
    if (name === undefined) return false;
    if (name === key) return isPropertyAssignment(property);
  }
  return false;
}
