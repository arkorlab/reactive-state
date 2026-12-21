import {
  type CallExpression,
  type Identifier,
  isArrayTypeNode,
  isCallExpression,
  isIdentifier,
  isImportTypeNode,
  isShorthandPropertyAssignment,
  isTypeQueryNode,
  type Node,
  isLiteralTypeNode,
  isNumericLiteral,
  isParenthesizedTypeNode,
  isPrefixUnaryExpression,
  isPropertySignatureDeclaration,
  isStringLiteral,
  isTupleTypeNode,
  isTypeLiteralNode,
  isTypeOperatorNode,
  isUnionTypeNode,
  SyntaxKind,
  type TypeNode,
} from 'typescript/ast';
import {
  type Checker,
  type Type,
  NodeBuilderFlags,
  TypeFlags,
  TypeFormatFlags,
} from 'typescript/sync';

import { referenceOf } from './scope.ts';
import { flagged, framedChecked } from './type-checker.ts';

const PRIMITIVES = new Set([
  SyntaxKind.BooleanKeyword,
  SyntaxKind.NumberKeyword,
  SyntaxKind.StringKeyword,
]);
const LITERALS = new Set([
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TrueKeyword,
]);
const INFERRED = new WeakMap<Identifier | CallExpression, string | undefined>();
// eslint-disable-next-line no-bitwise -- Ask the checker to expand the root alias without truncating its structural type.
const NODE_FLAGS = NodeBuilderFlags.InTypeAlias | NodeBuilderFlags.NoTruncation;
// eslint-disable-next-line no-bitwise -- The emitted text must use the same representation as the checked syntax.
const TEXT_FLAGS: TypeFormatFlags = TypeFormatFlags.InTypeAlias | TypeFormatFlags.NoTruncation;

/** The component types of a JSON type, and none for a leaf. Other type expressions need an annotation. */
function partsOf(type: TypeNode): readonly TypeNode[] | undefined {
  if (PRIMITIVES.has(type.kind)) return [];
  if (isLiteralTypeNode(type)) {
    const value = type.literal;
    const literal =
      LITERALS.has(value.kind) ||
      (isPrefixUnaryExpression(value) && isNumericLiteral(value.operand));
    return literal ? [] : undefined;
  }
  if (isArrayTypeNode(type)) return [type.elementType];
  if (isTupleTypeNode(type)) return type.elements;
  if (isUnionTypeNode(type)) return type.types;
  if (isParenthesizedTypeNode(type)) return [type.type];
  if (isTypeOperatorNode(type) && type.operator === SyntaxKind.ReadonlyKeyword) return [type.type];
  if (!isTypeLiteralNode(type) || type.members.length === 0) return undefined;
  const properties: TypeNode[] = [];
  for (const member of type.members) {
    // A member typed of nothing is of any value, which is no JSON type.
    if (
      !isPropertySignatureDeclaration(member) ||
      !(
        isIdentifier(member.name) ||
        isStringLiteral(member.name) ||
        isNumericLiteral(member.name)
      ) ||
      member.type === undefined
    )
      return undefined;
    properties.push(member.type);
  }
  return properties;
}

type Purpose = 'capture' | 'query' | 'refinement';

/** A closed type that has the same meaning in the generated module. */
function portable(type: TypeNode, purpose: Purpose): boolean {
  // A refinement augments an existing declaration. Any structural type independent of the
  // source module is usable here. Only inferred captures need the JSON admission rules.
  if (purpose === 'refinement') return independent(type);
  const pending = [type];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    // An optional prop can type a later edit. A captured value still has to be JSON.
    if (purpose !== 'capture' && next.kind === SyntaxKind.UndefinedKeyword) continue;
    const parts = partsOf(next);
    if (parts === undefined) return false;
    for (const part of parts) pending.push(part);
  }
  return true;
}

function independent(node: Node): boolean {
  if (isImportTypeNode(node) || referenceOf(node) !== undefined) return false;
  return node.forEachChild((child) => !independent(child) || undefined) !== true;
}

/** Syntax inspected and emitted from the same type, never a type name local to the source. */
function writtenType(checker: Checker, type: Type, purpose: Purpose): string | undefined {
  const written = checker.typeToTypeNode(type, undefined, NODE_FLAGS);
  return written !== undefined && portable(written, purpose)
    ? checker.typeToString(type, undefined, TEXT_FLAGS)
    : undefined;
}

/** The binding's inferred type, or slot zero of a React tuple returned directly from a hook. */
export function inferredCaptureType(binding: Identifier | CallExpression): string | undefined {
  if (INFERRED.has(binding)) return INFERRED.get(binding);
  const checked = framedChecked(binding);
  if (!checked) return;
  const { checker, node } = checked;
  const result = checker.getTypeAtLocation(node);
  const type = isCallExpression(binding) ? checker.getTypeOfPropertyOfType(result, '0') : result;
  const text = type && writtenType(checker, type, 'capture');
  INFERRED.set(binding, text);
  return text;
}

/** Ask about the entire query in the original scope, including any member selection. */
export function inferredQueryType(query: Node): string | undefined {
  if (!isTypeQueryNode(query) || query.typeArguments !== undefined) return;
  const checked = framedChecked(query);
  if (!checked) return;
  const { checker, node } = checked;
  return writtenType(checker, checker.getTypeAtLocation(node), 'query');
}

/**
 * The type a moved binding needs at every use. A single exit can narrow further than a guard
 * outside the new scope. Ask about the original reads together and keep the union, falling back
 * to the declared type if any read has that type or cannot be named at the destination.
 */
export function typeAtReads(
  reads: readonly Identifier[],
  purpose: 'capture' | 'narrowedCapture' | 'refinement',
  annotation?: string,
): string | undefined {
  const [first] = reads;
  const checked = first && framedChecked(first);
  if (!checked) return;
  const { checker, node } = checked;
  const symbol = isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
  if (!symbol) return;
  const uses: Node[] = [];
  for (const read of reads) {
    const at = framedChecked(read);
    if (at?.checker !== checker) return;
    uses.push(at.node);
  }
  const declared = checker.getTypeOfSymbol(symbol);
  const types = useTypes(checker, uses, purpose === 'capture' ? undefined : declared);
  if (types === undefined || types.length === 0) return;
  const parts = new Set<string>();
  for (const type of types) {
    const text = writtenType(checker, type, purpose === 'refinement' ? 'refinement' : 'capture');
    if (text === undefined) return commonConstraint(checker, types, declared, annotation);
    parts.add(text);
  }
  return [...parts].join(' | ');
}

/** The checker can give one literal a fresh and a regular identity. Structurally
 * assignable objects can still support different property reads. */
function regularId(type: Type): number {
  return type.isLiteralType() ? (type.getRegularType() ?? type).id : type.id;
}

/** A union of fresh literals may receive a new identity at the read even if
 * every constituent is unchanged. Compare alternatives irrespective of order. */
function sameType(original: Type, read: Type): boolean {
  if (original.id === read.id) return true;
  if (!original.isUnionType() || !read.isUnionType())
    return regularId(original) === regularId(read);
  const ids = new Set(original.getTypes().map((type) => regularId(type)));
  const members = read.getTypes();
  return ids.size === members.length && members.every((part) => ids.has(regularId(part)));
}

/** Each distinct reachable type, or none if any read still needs the original type. */
function useTypes(
  checker: Checker,
  uses: readonly Node[],
  original: Type | undefined,
): readonly Type[] | undefined {
  const types = new Map<number, Type>();
  for (const type of checker.getTypeAtLocation(uses)) {
    if (flagged(type.flags, TypeFlags.Any, TypeFlags.Unknown)) return;
    if (original && sameType(original, type)) return;
    if (flagged(type.flags, TypeFlags.Never)) continue;
    types.set(type.id, type);
  }
  return [...types.values()];
}

/** A named or recursive type may have no closed spelling in this module.
 * Keep its destination name when the checker proves a common constraint. */
function commonConstraint(
  checker: Checker,
  types: readonly Type[],
  declared: Type,
  annotation: string | undefined,
): string | undefined {
  const nonNullable = (type: Type) => checker.getNonNullableType(type).id === type.id;
  if (annotation === undefined || nonNullable(declared) || types.some((type) => !nonNullable(type)))
    return;
  return `(${annotation}) & {}`;
}
