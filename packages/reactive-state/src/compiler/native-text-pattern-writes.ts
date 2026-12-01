import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { nativeCallableSource } from './native-out-writes.ts';

interface PatternTarget {
  readonly pattern: Expression;
  readonly method: string;
}

const WRAPPER = { reflectedSlots: 3 } as const;
const TEXT_METHODS: ReadonlySet<string> = new Set([
  'match',
  'matchAll',
  'replace',
  'replaceAll',
  'search',
  'split',
]);

/** Native text match and replace retain their first pattern's selected symbol-method writes. */
export function nativeTextPatternTargets(call: CallExpression): readonly PatternTarget[] {
  const callee = unwrapped(call.expression);
  const found: PatternTarget[] = [];
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const method = frameMemberName(callee);
    if (method !== undefined && TEXT_METHODS.has(method) && primitiveText(callee.expression)) {
      const pattern = fixedPrefix(call, call.arguments, 1)?.[0];
      if (pattern !== undefined) found.push({ pattern, method: symbolMethod(method) });
    }
  }
  const borrowed = borrowedPattern(call);
  if (borrowed !== undefined) found.push(borrowed);
  const bound = boundCallOf(call);
  if (bound !== undefined) {
    const given = fixedPrefix(bound.binding, bound.binding.arguments, 2);
    const receiver = given?.[0];
    const pattern = given?.[1] ?? fixedPrefix(call, call.arguments, 1)?.[0];
    const target = selectedPattern(bound.source, receiver, pattern);
    if (target !== undefined && given !== undefined) found.push(target);
  }
  return found;
}

/** Fixed native wrappers select the actual text receiver and first pattern independently. */
function borrowedPattern(call: CallExpression): PatternTarget | undefined {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const given = fixedPrefix(call, call.arguments, WRAPPER.reflectedSlots);
    const [source, receiver, list] = given ?? [];
    return source === undefined ? undefined : appliedPattern(call, source, receiver, list);
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  const given = fixedPrefix(call, call.arguments, 2);
  if (given === undefined) return undefined;
  if (method === 'call') return selectedPattern(callee.expression, given[0], given[1]);
  return method === 'apply'
    ? appliedPattern(call, callee.expression, given[0], given[1])
    : undefined;
}

/** A source-written fixed applied tuple preserves the same first pattern argument. */
function appliedPattern(
  call: CallExpression,
  source: Expression,
  receiver: Expression | undefined,
  list: Expression | undefined,
): PatternTarget | undefined {
  const given = list === undefined ? undefined : framedAppliedArguments(call, list);
  const pattern = given === undefined ? undefined : fixedPrefix(call, given, 1)?.[0];
  return selectedPattern(source, receiver, pattern);
}

/** Exact unshadowed native String prototype identities never classify an ordinary own method. */
function selectedPattern(
  source: Expression,
  receiver: Expression | undefined,
  pattern: Expression | undefined,
): PatternTarget | undefined {
  if (receiver === undefined || pattern === undefined || !primitiveText(receiver)) return undefined;
  const path = nativeCallableSource(source).path?.join('.');
  const method =
    path?.startsWith('String.prototype.') === true
      ? path.slice('String.prototype.'.length)
      : undefined;
  return method !== undefined && TEXT_METHODS.has(method)
    ? { pattern, method: symbolMethod(method) }
    : undefined;
}

/** Unknown spreads before the selected prefix provide no positional proof. */
function fixedPrefix(
  call: CallExpression,
  given: readonly Expression[],
  limit: number,
): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, given, limit);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** Primitive text literals and untagged templates retain their category through whole immutable lexical aliases. */
function primitiveText(expression: Expression): boolean {
  const seen = new Set<Node>();
  let value = unwrapped(expression);
  while (!seen.has(value)) {
    seen.add(value);
    if (
      isStringLiteral(value) ||
      isNoSubstitutionTemplateLiteral(value) ||
      isTemplateExpression(value)
    )
      return true;
    if (!isIdentifier(value)) return false;
    const declaration = frameDeclarationOf(value);
    if (
      declaration === undefined ||
      !isVariableDeclaration(declaration) ||
      !isIdentifier(declaration.name) ||
      declaration.initializer === undefined
    )
      return false;
    const statement = declaration.parent.parent;
    if (
      !isVariableStatement(statement) ||
      !/^const\b/u.test(statement.declarationList.getText(statement.getSourceFile()))
    )
      return false;
    value = unwrapped(declaration.initializer);
  }
  return false;
}

/** replaceAll uses the same native pattern protocol after its global-flag check. */
function symbolMethod(method: string): string {
  return method === 'replaceAll' ? 'Symbol.replace' : `Symbol.${method}`;
}
