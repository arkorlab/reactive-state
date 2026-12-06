import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAssignmentOperator,
  isBigIntLiteral,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isComputedPropertyName,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionWithTypeArguments,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  NodeFlags,
  type ObjectBindingPattern,
  type PropertyAccessExpression,
  type PropertyName,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf, KEY_READERS, useOf } from './code-globals.ts';
import { assignmentPatternDefault } from './framed-assignment-patterns.ts';
import { constantKey, frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { declarationOf } from './framed-declarations.ts';
import { framedPatternDefaults } from './framed-pattern-defaults.ts';
import { framedPropertyNames } from './framed-symbol-keys.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { memberName } from './write-member-names.ts';

/**
 * Where the code reads what may be a `TextDecoder`'s `decode` without calling it there, which the
 * compile follows no further: `decode` read by its name otherwise than as the member a call calls,
 * or any member read by a key the compile cannot read — off anything but what the code shows holds
 * no such member (`inertObject`), since what an object inherits is not shown otherwise:
 * `Object.setPrototypeOf(record, TextDecoder.prototype)`.
 */

/**
 * What `node` reads a possible `decode` off, where the code does not call it there: `decode` read
 * by its name otherwise than as the member a call calls — `decoder.decode.call(…)`, taken apart,
 * `const { decode } = decoder`, `Reflect.get(decoder, 'decode')` — or any member read by a key the
 * compile cannot read, called or not: `decoder[key](…)`, `Reflect.get(TextDecoder.prototype, key)`,
 * `const { [key]: read } = decoder`. Of a pattern of no value the code shows, the pattern itself.
 */
export function decodeReadOf(node: Node): Node | undefined {
  if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
    const key = keyOf(node);
    return key === undefined || (key === 'decode' && calledAt(node) === undefined)
      ? node.expression
      : undefined;
  }
  if (isCallExpression(node)) return keyReadOf(node);
  return patternReadOf(node);
}

/**
 * What a pattern takes a possible `decode` apart of: `const { decode } = decoder`, `({ [key]: read }
 * = decoder)` — the value a declaration or an assignment gives it, or the pattern of one it does not
 * show.
 */
function patternReadOf(node: Node): Node | undefined {
  if (isBindingElement(node)) {
    const key =
      node.propertyName === undefined ? frameMemberName(node) : propertyKey(node.propertyName);
    return isObjectBindingPattern(node.parent) && maybeDecode(key)
      ? patternSource(node.parent)
      : undefined;
  }
  if (!isPropertyAssignment(node) && !isShorthandPropertyAssignment(node)) return undefined;
  if (!assignmentPatternDefault(node) || !maybeDecode(propertyKey(node.name))) return undefined;
  const literal = node.parent;
  const { parent } = literal;
  return isBinaryExpression(parent) && parent.left === literal ? parent.right : literal;
}

/**
 * Whether `source` is what `TextDecoder.prototype` answers that may be `decode`, through the
 * constants it is declared by: read by that name, or by a key the compile cannot read
 * (`decodeReadOf`), `TextDecoder.prototype[key]`, `Reflect.get(TextDecoder.prototype, key)`.
 */
export function prototypeDecode(source: Expression): boolean {
  const value = declaredValue(source);
  const read = isIdentifier(value) ? destructuredDecodeSource(value) : decodeReadOf(value);
  return (
    read !== undefined &&
    isExpression(read) &&
    nativeCallableSource(read).path?.join('.') === 'TextDecoder.prototype'
  );
}

/** A stable binding can take `decode` directly from its written receiver. */
function destructuredDecodeSource(name: Identifier): Expression | undefined {
  const selected = frameBindingOf(name);
  if (selected?.keys.length !== 1 || selected.keys[0] !== 'decode') return undefined;
  const { binding } = selected;
  return isVariableDeclaration(binding) &&
    keptConstant(binding) &&
    framedPatternDefaults(name, binding)?.length === 0
    ? binding.initializer
    : undefined;
}

/** What `value` is declared of, through the constants it is declared by, in turn. */
export function declaredValue(value: Expression): Expression {
  const seen = new Set<Expression>();
  let at = unwrapped(value);
  while (isIdentifier(at) && !seen.has(at)) {
    seen.add(at);
    const declaration = declarationOf(at);
    if (
      declaration === undefined ||
      !isVariableDeclaration(declaration) ||
      !isIdentifier(declaration.name) ||
      declaration.initializer === undefined ||
      !keptConstant(declaration)
    )
      break;
    at = unwrapped(declaration.initializer);
  }
  return at;
}

/** The call `access` is the callee of. */
export function calledAt(access: Node): CallExpression | undefined {
  const { at, parent } = useOf(access);
  return isCallExpression(parent) && parent.expression === at ? parent : undefined;
}

/**
 * The key a member access reads by, where the code shows it: a name, text, a number or a constant
 * of them, `decode` of `decoder[name]` of `const name = 'decode'`, or a well-known symbol.
 */
export function keyOf(
  access: PropertyAccessExpression | ElementAccessExpression,
): string | undefined {
  return isPropertyAccessExpression(access) ? access.name.text : keyText(access.argumentExpression);
}

/** A key the code shows, or a well-known symbol, which names no member as text. */
function keyText(key: Expression): string | undefined {
  const text = constantKey(key);
  if (text !== undefined) return text;
  return framedPropertyNames(key)?.length === 0
    ? (globalPathOf(unwrapped(key))?.join('.') ?? 'Symbol')
    : undefined;
}

/** Whether a key may be `decode`: that, or one the compile cannot read. */
function maybeDecode(key: string | undefined): boolean {
  return key === undefined || key === 'decode';
}

/**
 * What a key reader — `Reflect.get(target, key)`, a property's descriptor — reads a possible
 * `decode` off; of what a spread hands it, the call itself.
 */
function keyReadOf(call: CallExpression): Node | undefined {
  if (!KEY_READERS.has(globalPathOf(unwrapped(call.expression))?.join('.') ?? '')) return undefined;
  const [target, key] = call.arguments;
  if (target !== undefined && isSpreadElement(target)) return call;
  if (target === undefined || key === undefined) return undefined;
  return isSpreadElement(key) || maybeDecode(keyText(key)) ? target : undefined;
}

/** What a pattern takes apart: the value a declaration gives it, or the pattern of one it shows not. */
function patternSource(pattern: ObjectBindingPattern): Node {
  const declaration = pattern.parent;
  return isVariableDeclaration(declaration) && declaration.initializer !== undefined
    ? declaration.initializer
    : pattern;
}

/** The key an object literal's member names, where the code shows it, computed of a constant too. */
function propertyKey(name: PropertyName): string | undefined {
  return isComputedPropertyName(name) ? keyText(name.expression) : memberName(name);
}

/**
 * Whether `object` holds no `decode` the code does not show, whatever key reads it: text, a number,
 * or a literal of such values alone — no function, no spread, no `__proto__` entry — written there,
 * or kept by a constant of the module's own that it hands nowhere and writes by no key the compile
 * cannot read, nor `__proto__`. The platform's own prototypes are taken as it makes them.
 */
export function inertObject(object: Node): boolean {
  if (!isExpression(object)) return false;
  const value = unwrapped(object);
  if (inertValue(value)) return true;
  if (!isIdentifier(value)) return false;
  const declaration = declarationOf(value);
  if (
    declaration === undefined ||
    !isVariableDeclaration(declaration) ||
    !isIdentifier(declaration.name) ||
    declaration.initializer === undefined ||
    !keptConstant(declaration)
  )
    return false;
  const initial = unwrapped(declaration.initializer);
  return primitive(initial) || (inertValue(initial) && keptApart(declaration, declaration.name));
}

/** A constant, `const decoder = new TextDecoder()`, of no statement the module exports. */
export function keptConstant(declaration: VariableDeclaration): boolean {
  const list = declaration.parent;
  // eslint-disable-next-line no-bitwise -- TypeScript records const declarations in these flags.
  if (!isVariableDeclarationList(list) || (list.flags & NodeFlags.Const) === 0) return false;
  const statement = list.parent;
  return !(
    isVariableStatement(statement) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true
  );
}

/** Text, a number, or an object or an array literal of such values alone. */
function inertValue(value: Expression): boolean {
  if (primitive(value)) return true;
  if (isArrayLiteralExpression(value))
    return value.elements.every(
      (each) => isExpression(each) && !isSpreadElement(each) && inertValue(unwrapped(each)),
    );
  return (
    isObjectLiteralExpression(value) &&
    value.properties.every((member) => {
      return (
        isPropertyAssignment(member) &&
        (isComputedPropertyName(member.name) || memberName(member.name) !== '__proto__') &&
        inertValue(unwrapped(member.initializer))
      );
    })
  );
}

/** Text, a number, a boolean or `null` written there, which no key reads `decode` of. */
function primitive(value: Expression): boolean {
  if (isPrefixUnaryExpression(value)) return isNumericLiteral(unwrapped(value.operand));
  return (
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isTemplateExpression(value) ||
    isNumericLiteral(value) ||
    isBigIntLiteral(value) ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword ||
    value.kind === SyntaxKind.NullKeyword
  );
}

/** Whether every read of the constant `name` declares reads a member of it alone (`memberRead`). */
function keptApart(declaration: VariableDeclaration, name: Identifier): boolean {
  let kept = true;
  const visit = (node: Node): void => {
    if (!kept || isTypeOnly(node)) return;
    if (node !== name && isIdentifier(node) && node.text === name.text && readsBinding(node)) {
      // A read of the name the compile resolves to no other binding is taken for the constant's.
      const binding = declarationOf(node);
      if (binding === undefined || binding === declaration) kept = memberRead(node);
    }
    node.forEachChild(visit);
  };
  name.getSourceFile().forEachChild(visit);
  return kept;
}

/** A member read that neither hands off its receiver nor writes an unknown key or `__proto__`. */
function memberRead(read: Identifier): boolean {
  const { at, parent } = useOf(read);
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return false;
  let located = useOf(parent);
  while (
    isExpressionWithTypeArguments(located.parent) &&
    located.parent.expression === located.at
  ) {
    located = useOf(located.parent);
  }
  const { at: member, parent: use } = located;
  if (
    (isCallExpression(use) && use.expression === member) ||
    (isTaggedTemplateExpression(use) && use.tag === member)
  )
    return false;
  const key = keyOf(parent);
  return (key !== undefined && key !== '__proto__') || !writtenAt(parent);
}

/** Whether `access` is written where it stands: assigned, counted, deleted, or a pattern's target. */
function writtenAt(access: Node): boolean {
  const { at, parent } = useOf(access);
  if (isBinaryExpression(parent))
    return parent.left === at && isAssignmentOperator(parent.operatorToken.kind);
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent))
    return (
      parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken
    );
  if (isForInStatement(parent) || isForOfStatement(parent)) return parent.initializer === at;
  return isDeleteExpression(parent) || assignmentPatternDefault(at);
}
