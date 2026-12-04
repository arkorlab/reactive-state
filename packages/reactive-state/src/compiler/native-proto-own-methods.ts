import {
  type CallExpression,
  type Expression,
  type Identifier,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type PropertyName,
  type SourceFile,
  isArrayLiteralExpression,
  isAwaitExpression,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTypeNode,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import { framedWrittenSource } from './framed-native-evaluation.ts';
import { framedLogicalValues } from './framed-native-logical-values.ts';
import { framedCallReturns } from './framed-values.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { handsBagToUnknown, originsOf, sharesOrigin } from './native-proto-aliases.ts';
import { patternLeafTargets } from './native-proto-member-writes.ts';
import { bindingProjectionOf } from './native-proto-selections.ts';
import { parameterSources } from './native-proto-supplied.ts';
import { writtenArgumentBy, writtenBy } from './written.ts';

/**
 * Whether a receiver on which `.hasOwnProperty(key)` is called may carry an own or custom
 * prototype `hasOwnProperty` method rather than `Object.prototype.hasOwnProperty`.
 */

/** Whether `bag` may carry a non-native `hasOwnProperty` property or prototype in source. */
export function overridesHasOwnProperty(bag: Identifier, ownCall: CallExpression): boolean {
  const file = bag.getSourceFile();
  const readerOrigins = new Set(originsOf(bag));
  if (readerOrigins.size === 0) return true;
  const pending: Expression[] = [bag];
  const seen = new Set<Node>();
  function visitPrototype(proto: Expression): void {
    for (const origin of originsOf(proto)) readerOrigins.add(origin);
    pending.push(proto);
  }
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (isIdentifier(value)) {
      const sources = identifierSources(value);
      if (sources.length === 0) return true;
      pending.push(...sources);
      continue;
    }
    if (expressionOverridesHasOwn(value, pending, visitPrototype)) return true;
  }
  return writesHasOwnPropertyOn(file, readerOrigins, ownCall);
}

function identifierSources(name: Identifier): readonly Expression[] {
  const projected = bindingProjectionOf(name, []);
  if (
    projected === undefined ||
    projected.omitted ||
    projected.keys.length > 0 ||
    projected.defaults.length > 0
  )
    return [];
  const sources: Expression[] = [...framedAssignedValues(name)];
  const { binding } = projected;
  if (binding.initializer !== undefined) sources.push(binding.initializer);
  if (isParameterDeclaration(binding)) return parameterSources(binding, sources);
  return sources;
}

function expressionOverridesHasOwn(
  value: Expression,
  pending: Expression[],
  visitPrototype: (proto: Expression) => void,
): boolean {
  if (isAwaitExpression(value)) {
    pending.push(value.expression);
    return false;
  }
  if (isArrayLiteralExpression(value)) return false;
  if (isObjectLiteralExpression(value))
    return objectOverridesHasOwn(value, pending, visitPrototype);
  if (isConditionalExpression(value)) {
    pending.push(value.whenTrue, value.whenFalse);
    return false;
  }
  const logical = framedLogicalValues(value);
  if (logical !== undefined) {
    pending.push(...logical);
    return false;
  }
  if (isNewExpression(value)) return constructionOverridesHasOwn(value, pending);
  if (!isCallExpression(value)) return true;
  return callOverridesHasOwn(value, pending, visitPrototype);
}

function objectOverridesHasOwn(
  object: ObjectLiteralExpression,
  pending: Expression[],
  visitPrototype: (proto: Expression) => void,
): boolean {
  for (const property of object.properties) {
    if (propertyOverridesHasOwn(property, pending, visitPrototype)) return true;
  }
  return false;
}

function propertyOverridesHasOwn(
  property: ObjectLiteralExpression['properties'][number],
  pending: Expression[],
  visitPrototype: (proto: Expression) => void,
): boolean {
  if (isSpreadAssignment(property)) {
    const spread = unwrapped(property.expression);
    if (!isObjectLiteralExpression(spread) && !isIdentifier(spread)) return true;
    pending.push(spread);
    return false;
  }
  if (
    isPropertyAssignment(property) &&
    (isIdentifier(property.name) || isStringLiteral(property.name)) &&
    property.name.text === '__proto__'
  ) {
    const proto = unwrapped(property.initializer);
    if (!isObjectLiteralExpression(proto) && !isIdentifier(proto)) return true;
    visitPrototype(proto);
    return false;
  }
  const names = propertyKeyNames(property.name);
  return names === undefined || names.includes('hasOwnProperty');
}

function propertyKeyNames(name: PropertyName | undefined): readonly string[] | undefined {
  if (name === undefined) return undefined;
  if (isComputedPropertyName(name)) return framedKeyNames(name.expression);
  if (isNumericLiteral(name)) return [String(Number(name.text))];
  if (isIdentifier(name) || isStringLiteral(name) || isNoSubstitutionTemplateLiteral(name))
    return [name.text];
  return undefined;
}

function constructionOverridesHasOwn(value: NewExpression, pending: Expression[]): boolean {
  const path = nativeCallableSource(unwrapped(value.expression)).path?.join('.');
  if (path === 'Array') return false;
  if (path !== 'Object') return true;
  const [first] = value.arguments ?? [];
  if (first === undefined) return false;
  if (isSpreadElement(first)) return true;
  pending.push(first);
  return false;
}

function callOverridesHasOwn(
  value: CallExpression,
  pending: Expression[],
  visitPrototype: (proto: Expression) => void,
): boolean {
  const path = nativeCallableSource(unwrapped(value.expression)).path?.join('.');
  if (path === 'JSON.parse') return parsedOverridesHasOwn(value);
  if (path === 'Array') return false;
  if (path === 'Object') return objectCallOverridesHasOwn(value, pending);
  if (path === 'Object.create') return objectCreateOverridesHasOwn(value, visitPrototype);
  if (path === 'Object.assign') return objectAssignOverridesHasOwn(value, pending);
  const returned = framedCallReturns(value, frameDeclarationOf);
  if (returned === undefined || returned.length === 0) return true;
  pending.push(...returned);
  return false;
}

/** A known JSON container keeps the inherited method unless the parsed keys shadow it. */
function parsedOverridesHasOwn(value: CallExpression): boolean {
  const [input] = value.arguments;
  if (input === undefined || value.arguments.length !== 1 || isSpreadElement(input)) return true;
  const text = framedWrittenSource(input);
  if (text === undefined || (!isStringLiteral(text) && !isNoSubstitutionTemplateLiteral(text)))
    return true;
  try {
    const parsed: unknown = JSON.parse(text.text);
    return typeof parsed !== 'object' || parsed === null || Object.hasOwn(parsed, 'hasOwnProperty');
  } catch {
    return true;
  }
}

function objectCallOverridesHasOwn(value: CallExpression, pending: Expression[]): boolean {
  const [first] = value.arguments;
  if (first === undefined) return false;
  if (isSpreadElement(first)) return true;
  pending.push(first);
  return false;
}

function objectCreateOverridesHasOwn(
  value: CallExpression,
  visitPrototype: (proto: Expression) => void,
): boolean {
  const [proto, descriptors] = value.arguments;
  if (proto === undefined || descriptors !== undefined || isSpreadElement(proto)) return true;
  if (unwrapped(proto).kind === SyntaxKind.NullKeyword) return true;
  if (nativeCallableSource(proto).path?.join('.') === 'Object.prototype') return false;
  visitPrototype(proto);
  return false;
}

function objectAssignOverridesHasOwn(value: CallExpression, pending: Expression[]): boolean {
  if (value.arguments.slice(1).some((source) => writesPrototypeKey(source))) return true;
  for (const each of value.arguments) {
    if (isSpreadElement(each)) return true;
    pending.push(each);
  }
  return false;
}

/** Assignment invokes an inherited setter for an enumerable own `__proto__` source key. */
function writesPrototypeKey(input: Expression): boolean {
  const object = framedWrittenSource(input);
  if (object === undefined || !isObjectLiteralExpression(object)) return true;
  return object.properties.some((property) => {
    if (isSpreadAssignment(property)) return true;
    if (isPrototypeEntry(property)) return false;
    const names = propertyKeyNames(property.name);
    return names === undefined || names.includes('__proto__');
  });
}

function writesHasOwnPropertyOn(
  file: SourceFile,
  bagOrigins: ReadonlySet<Node>,
  ownCall: CallExpression,
): boolean {
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      node !== ownCall &&
      (isCallExpression(node) || isNewExpression(node)) &&
      handsBagToUnknown(node, bagOrigins)
    )
      return true;
    const targets = [writtenBy(node), ...writtenArgumentBy(node)];
    if (targets.some((each) => each !== undefined && writeOverridesHasOwn(node, each, bagOrigins)))
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

function writeOverridesHasOwn(node: Node, target: Node, bagOrigins: ReadonlySet<Node>): boolean {
  if (!isExpression(target)) return false;
  if (isCallExpression(node))
    return canChangeReaderOf(target, bagOrigins) || writesReaderMember(target, bagOrigins);
  return patternLeafTargets(target).some((leaf) => writesReaderMember(leaf, bagOrigins));
}

function writesReaderMember(target: Expression, bagOrigins: ReadonlySet<Node>): boolean {
  const member = unwrapped(target);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  if (!canChangeReaderOf(member.expression, bagOrigins)) return false;
  const name = frameMemberName(member);
  return name === undefined || name === 'hasOwnProperty' || name === '__proto__';
}

/** A bag can use its own reader or inherit the reader from the native object prototype. */
function canChangeReaderOf(value: Expression, bagOrigins: ReadonlySet<Node>): boolean {
  return (
    sharesOrigin(value, bagOrigins) ||
    nativeCallableSource(value).path?.join('.') === 'Object.prototype'
  );
}
