/**
 * Whether an expression a mapper of `Array.from` answers positively yields an immutable primitive
 * or an untouched fresh native object holding none of the mapper's formal (`isFresh`).
 */

import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isDeleteExpression,
  isExpression,
  isIdentifier,
  isIfStatement,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVoidExpression,
  type Node,
  type PropertyAssignment,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { assignedTo } from './write-declarations.ts';
import { PRIMITIVES } from './write-handed-alternatives.ts';
import { type Callable, type Callees, isCallable } from './write-handed-formals.ts';
import { freshNative } from './write-handed-natives.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { referencesOf } from './write-handed-references.ts';
import { isWrapping, outerOf, ownedBy, scopeOf } from './write-handed-syntax.ts';
import { memberName } from './write-member-names.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

/** Binary operators whose evaluation always yields a primitive, holding no object reference. */
export const PRIMITIVE_BINARY: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandToken,
  SyntaxKind.AsteriskAsteriskToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.BarToken,
  SyntaxKind.CaretToken,
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.InKeyword,
  SyntaxKind.InstanceOfKeyword,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.LessThanLessThanToken,
  SyntaxKind.LessThanToken,
  SyntaxKind.MinusToken,
  SyntaxKind.PercentToken,
  SyntaxKind.PlusToken,
  SyntaxKind.SlashToken,
]);

/** Direct `Math` static methods whose calls always evaluate to primitive numbers. */
const FRESH_MATH: ReadonlySet<string> = new Set([
  'Math.abs',
  'Math.acos',
  'Math.acosh',
  'Math.asin',
  'Math.asinh',
  'Math.atan',
  'Math.atan2',
  'Math.atanh',
  'Math.cbrt',
  'Math.ceil',
  'Math.clz32',
  'Math.cos',
  'Math.cosh',
  'Math.exp',
  'Math.expm1',
  'Math.f16round',
  'Math.floor',
  'Math.fround',
  'Math.hypot',
  'Math.imul',
  'Math.log',
  'Math.log1p',
  'Math.log2',
  'Math.log10',
  'Math.max',
  'Math.min',
  'Math.pow',
  'Math.random',
  'Math.round',
  'Math.sign',
  'Math.sin',
  'Math.sinh',
  'Math.sqrt',
  'Math.sumPrecise',
  'Math.tan',
  'Math.tanh',
  'Math.trunc',
]);

/** Direct `Intl` constructors, excluding `.call`/`.apply`/`.bind` receiver-borrowing paths. */
const INTL_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'Intl.Collator',
  'Intl.DateTimeFormat',
  'Intl.DisplayNames',
  'Intl.DurationFormat',
  'Intl.ListFormat',
  'Intl.Locale',
  'Intl.NumberFormat',
  'Intl.PluralRules',
  'Intl.RelativeTimeFormat',
  'Intl.Segmenter',
]);

/** Direct `Intl` static functions that allocate fresh locale lists. */
const INTL_FUNCTIONS: ReadonlySet<string> = new Set([
  'Intl.getCanonicalLocales',
  'Intl.supportedValuesOf',
  ...[...INTL_CONSTRUCTORS].map((name) => `${name}.supportedLocalesOf`),
]);

/** Whether `member` is a noncomputed `__proto__: value` prototype setter on an object literal. */
export function isPrototypeSetter(member: PropertyAssignment): boolean {
  return !isComputedPropertyName(member.name) && memberName(member.name) === '__proto__';
}

/** Whether `value` positively evaluates to a primitive or untouched fresh native result. */
export function isFresh(value: Expression, callees: Callees): boolean {
  const seen = new Set<Node>();
  const aliases: Identifier[] = [];
  let at = unwrapped(value);
  while (isIdentifier(at)) {
    if (globalOf(at) === 'undefined') return true;
    const held = constantInitializer(at);
    if (held === undefined || seen.has(held)) return false;
    seen.add(held);
    aliases.push(at);
    at = unwrapped(held);
  }
  if (isPrimitiveValue(at)) return true;
  if (!isFreshObject(at, callees)) return false;
  return aliases.length === 0 || aliasesUntouched(aliases);
}

/** Whether `node` always evaluates to an immutable primitive value rather than an object. */
function isPrimitiveValue(node: Expression): boolean {
  if (PRIMITIVES.has(node.kind) && !isRegularExpressionLiteral(node)) return true;
  if (isUnaryPrimitive(node)) return true;
  return isBinaryExpression(node) && PRIMITIVE_BINARY.has(node.operatorToken.kind);
}

/** Whether `node` is a unary expression whose evaluation always yields a primitive. */
function isUnaryPrimitive(node: Expression): boolean {
  return (
    isVoidExpression(node) ||
    isTypeOfExpression(node) ||
    isDeleteExpression(node) ||
    isPrefixUnaryExpression(node) ||
    isPostfixUnaryExpression(node)
  );
}

/** Native constructors from the fresh-call group that also allocate when invoked with `new`. */
const FRESH_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'Boolean',
  'Date',
  'Headers',
  'Number',
  'RegExp',
  'String',
  'TextDecoder',
  'TextEncoder',
  'URL',
  'URLSearchParams',
  ...INTL_CONSTRUCTORS,
]);

/** Whether `node` constructs or answers a fresh native object holding no formal reference. */
function isFreshObject(node: Expression, callees: Callees): boolean {
  if (isRegularExpressionLiteral(node)) return true;
  if (isNewExpression(node))
    return FRESH_CONSTRUCTORS.has(callees.nativePathOf(node.expression) ?? '');
  if (!isCallExpression(node)) return false;
  const path = callees.nativePathOf(node.expression) ?? '';
  if (!freshCallPath(path)) return false;
  if (path === 'RegExp') return freshRegExpCall(node);
  if (path === 'JSON.parse') return freshJsonParseCall(node);
  return true;
}

/**
 * Whether a direct call on `path` answers a fresh native value: exact `Math` and `Intl` members
 * only, never `.call`/`.apply`/`.bind` paths where legacy `Intl` constructors can return `this`.
 */
function freshCallPath(path: string): boolean {
  if (path.startsWith('Math.')) return FRESH_MATH.has(path);
  if (path.startsWith('Intl.')) return INTL_CONSTRUCTORS.has(path) || INTL_FUNCTIONS.has(path);
  return freshNative(path);
}

/**
 * Whether `RegExp(...)` called without `new` is guaranteed to allocate a fresh `RegExp` rather
 * than returning a `RegExp`-like first argument unchanged when `flags` is omitted or `undefined`.
 */
function freshRegExpCall(call: CallExpression): boolean {
  if (call.arguments.length === 0) return true;
  const [pattern, flags] = call.arguments;
  if (pattern === undefined || isSpreadElement(pattern)) return false;
  const patternOrigin = constantOrigin(pattern);
  if (patternOrigin !== undefined && isPrimitiveValue(patternOrigin)) return true;
  if (flags === undefined || isSpreadElement(flags)) return false;
  const flagsOrigin = constantOrigin(flags);
  return flagsOrigin !== undefined && isTextLiteral(flagsOrigin);
}

/** Whether `node` always evaluates to a string primitive (`'...'` or template literal). */
function isTextLiteral(node: Expression): boolean {
  return (
    isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node) || isTemplateExpression(node)
  );
}

/** Whether `JSON.parse(...)` runs with no reviver or spread that could inject an external object. */
function freshJsonParseCall(call: CallExpression): boolean {
  return call.arguments.length <= 1 && !call.arguments.some((each) => isSpreadElement(each));
}

/**
 * Whether no `const` alias in `aliases` (or any transitive `const` alias of one) has member or
 * prototype writes, or leaves its declaring function through anything other than a pure return.
 */
function aliasesUntouched(aliases: readonly Identifier[]): boolean {
  const seen = new Set<Node>();
  const pending = [...aliases];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const declared = frameDeclarationOf(current);
    if (declared === undefined || !isVariableDeclaration(declared) || !isIdentifier(declared.name))
      return false;
    if (seen.has(declared)) continue;
    seen.add(declared);
    if (!declarationUntouched(declared, declared.name, pending)) return false;
  }
  return true;
}

/** Whether one `const` declaration's binding has no writes and only safe reads within its function. */
function declarationUntouched(
  declared: VariableDeclaration,
  name: Identifier,
  pending: Identifier[],
): boolean {
  const around = scopeOf(declared);
  if (isSourceFile(around) || !isCallable(around)) return false;
  if (assignedTo(declared, name).length > 0 || loopAssigned(declared)) return false;
  if (membersGiven(name).length > 0 || prototypesGiven(name).length > 0) return false;
  const uses = referencesOf({ name, declaration: declared, scope: around });
  for (const use of uses) {
    if (!untouchedUse(use, around, pending)) return false;
  }
  return true;
}

/**
 * Whether one read `use` of a fresh `const` binding cannot mutate it or expose it to mutation,
 * queuing any whole `const` alias initialized from `use` onto `pending`.
 */
function untouchedUse(use: Identifier, around: Callable, pending: Identifier[]): boolean {
  const start = outerOf(use);
  let cur: Node = start;
  for (;;) {
    const { parent } = cur;
    const answered = answersAround(parent, cur, around);
    if (answered !== undefined) return answered;
    const aliased = aliasTarget(parent, cur, start, pending);
    if (aliased !== undefined) return aliased;
    if (isSafeDiscard(parent, cur)) return true;
    if (!isFreshCarrier(parent, cur)) return false;
    cur = parent;
  }
}

/** Whether `parent` returns `cur` directly from `around`, or from a nested function (`false`). */
function answersAround(parent: Node, cur: Node, around: Callable): boolean | undefined {
  if (isReturnStatement(parent)) return ownedBy(parent, around);
  if (isArrowFunction(parent) && parent.body === cur) return parent === around;
  return undefined;
}

/** Whether `parent` initializes a whole `const` alias directly from `start`, queuing it on `pending`. */
function aliasTarget(
  parent: Node,
  cur: Node,
  start: Node,
  pending: Identifier[],
): boolean | undefined {
  if (!isVariableDeclaration(parent) || !isExpression(cur) || parent.initializer !== cur)
    return undefined;
  if (cur !== start || !isIdentifier(parent.name)) return false;
  if (constantInitializer(parent.name) === undefined) return false;
  pending.push(parent.name);
  return true;
}

/** Whether `parent` inspects or discards `cur` without mutating it or forwarding its reference. */
function isSafeDiscard(parent: Node, cur: Node): boolean {
  if (isVoidExpression(parent) || isTypeOfExpression(parent)) return true;
  if (isPrefixUnaryExpression(parent) && parent.operator === SyntaxKind.ExclamationToken)
    return true;
  if (isIfStatement(parent) && parent.expression === cur) return true;
  if (isConditionalExpression(parent) && parent.condition === cur) return true;
  if (!isBinaryExpression(parent)) return false;
  const kind = parent.operatorToken.kind;
  if (kind === SyntaxKind.CommaToken) return parent.left === cur;
  return (
    kind === SyntaxKind.EqualsEqualsEqualsToken || kind === SyntaxKind.ExclamationEqualsEqualsToken
  );
}

/** Whether `parent` forwards `cur` without mutating it, so `parent`'s own use decides safety. */
function isFreshCarrier(parent: Node, cur: Node): boolean {
  if (isWrapping(parent) || isArrayLiteralExpression(parent) || isObjectLiteralExpression(parent))
    return true;
  if (isSpreadElement(parent) || isSpreadAssignment(parent)) return parent.expression === cur;
  if (isPropertyAssignment(parent)) return parent.initializer === cur && !isPrototypeSetter(parent);
  if (isShorthandPropertyAssignment(parent))
    return parent.name === cur && parent.objectAssignmentInitializer === undefined;
  if (isConditionalExpression(parent)) return parent.condition !== cur;
  return isCarrierBinary(parent, cur);
}

/** Whether `parent` is a comma or short-circuit binary expression forwarding `cur`. */
function isCarrierBinary(parent: Node, cur: Node): boolean {
  if (!isBinaryExpression(parent)) return false;
  const kind = parent.operatorToken.kind;
  if (kind === SyntaxKind.CommaToken) return parent.right === cur;
  return (
    kind === SyntaxKind.AmpersandAmpersandToken ||
    kind === SyntaxKind.BarBarToken ||
    kind === SyntaxKind.QuestionQuestionToken
  );
}
