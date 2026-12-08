import {
  type ClassExpression,
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBigIntLiteral,
  isClassExpression,
  isIdentifier,
  isFunctionExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isStringLiteral,
  isTemplateExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { nativeArrayFactoryCall } from './native-array-factory-call.ts';
import { nativeArrayLengthValue } from './native-array-length.ts';
import { nativeBufferNumberValue } from './native-buffer-number.ts';
import { nativeCollectionSizeValue } from './native-collection-size.ts';
import { nativeFunctionLengthValue, nativeFunctionNameValue } from './native-function-length.ts';
import { operatorNativeHolders } from './native-operator-prototype.ts';
import { nativePrimitiveCallHolders } from './native-primitive-call.ts';
import { nativeRegExpPropertyHolders } from './native-regexp-boolean-getter.ts';
import { nativeStringLengthValue } from './native-string-length.ts';
import { nativeSymbolDescriptionValue } from './native-symbol-description.ts';
import {
  nativeTypedArrayBufferValue,
  nativeTypedArrayElementHolders,
  nativeTypedArrayLengthValue,
} from './native-typed-array-length.ts';
import { nativeUrlStringValue } from './native-url-string-getter.ts';

/** Native literal member reads can inherit Object.prototype unless the prototype is proven null. */
export function literalInheritsObject(target: Expression): boolean {
  const value = unwrapped(target);
  if (isClassExpression(value) || literalNativeHolders(value).length > 0) return true;
  if (!isObjectLiteralExpression(value)) return false;
  return !value.properties.some((property) => {
    if (!isPropertyAssignment(property)) return false;
    const name = property.name;
    return (
      (isIdentifier(name) || isStringLiteral(name)) &&
      name.text === '__proto__' &&
      unwrapped(property.initializer).kind === SyntaxKind.NullKeyword
    );
  });
}

/** Boxed primitive and fresh literal values retain their corresponding native prototype holder. */
function literalNativeHolder(target: Expression): string | undefined {
  const value = unwrapped(target);
  if (isArrayLiteralExpression(value)) return 'Array';
  if (
    isArrowFunction(value) ||
    isFunctionExpression(value) ||
    (isClassExpression(value) && !extendsBase(value))
  )
    return 'Function';
  if (
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isTemplateExpression(value)
  )
    return 'String';
  if (isNumericLiteral(value)) return 'Number';
  if (isBigIntLiteral(value)) return 'BigInt';
  if (isRegularExpressionLiteral(value)) return 'RegExp';
  if (value.kind === SyntaxKind.TrueKeyword || value.kind === SyntaxKind.FalseKeyword)
    return 'Boolean';
  return undefined;
}

/** A derived class's immediate prototype is its base constructor, not Function.prototype. */
function extendsBase(value: ClassExpression): boolean {
  return (
    value.heritageClauses?.some((clause) => clause.token === SyntaxKind.ExtendsKeyword) === true
  );
}

/** Written literal, operator and proven native-call results retain their possible boxed kinds. */
export function literalNativeHolders(target: Expression): readonly string[] {
  return operatorNativeHolders(target, (value) => {
    const literal = literalNativeHolder(value);
    if (literal !== undefined) return [literal];
    if (nativeArrayFactoryCall(value)) return ['Array'];
    if (nativeArrayLengthValue(value)) return ['Number'];
    if (nativeStringLengthValue(value)) return ['Number'];
    const typedArray = typedArrayHolders(value);
    if (typedArray.length > 0) return typedArray;
    if (nativeBufferNumberValue(value)) return ['Number'];
    const functionMetadata = [
      ...(nativeFunctionLengthValue(value) ? ['Number'] : []),
      ...(nativeFunctionNameValue(value) ? ['String'] : []),
    ];
    if (functionMetadata.length > 0) return functionMetadata;
    if (nativeCollectionSizeValue(value)) return ['Number'];
    if (nativePlatformStringValue(value)) return ['String'];
    const regexp = nativeRegExpPropertyHolders(value);
    if (regexp.length > 0) return regexp;
    const called = nativePrimitiveCallHolders(value);
    return called.length > 0 ? called : undefined;
  });
}

/** Typed array property alternatives may retain more than one prototype holder. */
function typedArrayHolders(value: Expression): readonly string[] {
  return [
    ...(nativeTypedArrayLengthValue(value) ? ['Number'] : []),
    ...(nativeTypedArrayBufferValue(value) ? ['ArrayBuffer'] : []),
    ...nativeTypedArrayElementHolders(value),
  ];
}

/** Native URL and known Symbol getters return strings. */
function nativePlatformStringValue(value: Expression): boolean {
  return nativeUrlStringValue(value) || nativeSymbolDescriptionValue(value);
}
