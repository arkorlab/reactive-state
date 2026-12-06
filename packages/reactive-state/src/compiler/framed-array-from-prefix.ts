import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  type NewExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import {
  framedQuietData,
  framedQuietPrimitive,
  framedQuietSource,
  framedWrittenSource,
} from './framed-native-evaluation.ts';
import {
  type FramedOwnerPrefixProof,
  framedQuietEvaluation,
  framedQuietOwnerPrefix,
} from './framed-native-prefix.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { quietJsonParse } from './framed-text-prefix.ts';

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

/** Literal string iteration contributes one non-Error slot per Unicode code point. */
export function copiedCharacter(
  text: string,
  index: number,
  placed: Expression[],
  source: Expression,
): boolean {
  const characters = text[Symbol.iterator]();
  for (let next = characters.next(); next.done !== true; next = characters.next()) {
    if (placed.length === index) return true;
    placed.push(source);
  }
  return false;
}

/** Earlier app calls can replace Error fields. Direct assignments to the tracked data are read at the observation. */
export function spreadMapperPrefix(
  call: CallExpression,
  point: Node,
  natives: ReadonlySet<string>,
): boolean {
  const proof: FramedOwnerPrefixProof = {
    primitive: (value) => {
      return (
        framedQuietPrimitive(value) ||
        (isBinaryExpression(value) &&
          value.operatorToken.kind === SyntaxKind.EqualsToken &&
          ownDataSlot(value.left))
      );
    },
    value: (value) => framedNativeConstructor(value, natives) || ownDataSlot(value),
    call: (prior) => {
      return (
        prior === call ||
        quietJsonParse(prior) ||
        literalMapperText(prior) !== undefined ||
        quietNativeCreation(prior, natives)
      );
    },
    construct: (prior) => quietNativeCreation(prior, natives),
    spread: (input, iterated) => {
      const value = framedWrittenSource(input);
      return (
        value !== undefined &&
        (isArrayLiteralExpression(value) ||
          (!iterated && copiesData(value)) ||
          literalMapperText(value) !== undefined)
      );
    },
  };
  return (
    call.arguments.every((argument) => framedQuietEvaluation(argument, proof)) &&
    framedQuietOwnerPrefix(call, proof) &&
    (!isExpression(point) || framedQuietOwnerPrefix(point, proof))
  );
}

/** A native creation, `new Error('x')` or `Error('x')`, from fresh data runs no application code. */
function quietNativeCreation(
  node: CallExpression | NewExpression,
  natives: ReadonlySet<string>,
): boolean {
  return (
    framedNativeConstructor(node.expression, natives) &&
    (node.arguments ?? []).every((arg) => framedQuietData(arg))
  );
}

/** An object literal of plain members, whose object spread reads no getter: copying it runs nothing. */
function copiesData(value: Expression): boolean {
  return (
    isObjectLiteralExpression(value) &&
    value.properties.every((member) => {
      return (
        isPropertyAssignment(member) ||
        isShorthandPropertyAssignment(member) ||
        isMethodDeclaration(member) ||
        isSpreadAssignment(member)
      );
    })
  );
}

/** Values observed when a copied element was read from a known own data field. */
export function copiedOwnField(input: Expression): readonly Expression[] | undefined {
  const member = framedQuietSource(input);
  if (
    member === undefined ||
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    !ownDataSlot(member)
  )
    return undefined;
  const key = frameMemberName(member);
  if (key === undefined) return undefined;
  const sources = framedSelectedValues(member.expression, [key], member);
  return sources.length > 0 && sources.every((each) => each.keys.length === 0)
    ? sources.map((each) => each.value)
    : undefined;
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
    if (name === key)
      return isPropertyAssignment(property) || isShorthandPropertyAssignment(property);
  }
  return false;
}
