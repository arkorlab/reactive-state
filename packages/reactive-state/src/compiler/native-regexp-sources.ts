import {
  type Expression,
  type Identifier,
  type Node,
  type SourceFile,
  isCallExpression,
  isClassDeclaration,
  isExpression,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isRegularExpressionLiteral,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedQuietOperand, framedRunsNoCode } from './framed-quiet-operands.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { constantValue } from './numbers.ts';
import { receiverSources } from './receiver-sources.ts';
import { bindingIdentifiers } from './scope.ts';
import { isScript } from './typescript.ts';
import { declaredAt } from './write-declarations.ts';
import { membersGiven } from './write-members.ts';

export interface RegExpHolder {
  readonly holder: string;
  readonly name: string;
  readonly path: readonly string[];
  readonly local?: true;
}

interface Reading {
  readonly parse: (file: string) => SourceFile;
}
const SOURCES = new WeakMap<Reading, Map<string, readonly Expression[]>>();
const CONSTRUCTORS: ReadonlySet<string> = new Set(['RegExp']);

/** Original native constructions retain one source identity through whole immutable pattern aliases. */
export function nativeRegExpSources(
  held: RegExpHolder,
  reading: Reading,
  nested = false,
): readonly Expression[] {
  if (!isScript(held.holder)) return [];
  const cache = SOURCES.get(reading) ?? new Map<string, readonly Expression[]>();
  SOURCES.set(reading, cache);
  const key = JSON.stringify([held.holder, held.name, held.path, held.local, nested]);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const source = reading.parse(held.holder);
  const value =
    held.local === true
      ? lexicalValue(source, held.name)
      : (declaredName(source, held.name) ?? exportedValue(source, held.name));
  if (value === undefined) return [];
  const pending = [...receiverSources(value, held.path)];
  if (nested && isIdentifier(value)) pending.push(...givenBelow(value, held.path));
  const result = patternsWithin(pending, nested);
  cache.set(key, result);
  return result;
}

/** A finite source-node worklist preserves the selected subtree and each native construction identity. */
function patternsWithin(pending: Node[], nested: boolean): readonly Expression[] {
  const patterns: Expression[] = [];
  const seen = new Set<Node>();
  for (let candidate = pending.pop(); candidate !== undefined; candidate = pending.pop()) {
    const actual = isExpression(candidate) ? unwrapped(candidate) : candidate;
    if (seen.has(actual)) continue;
    seen.add(actual);
    const pattern = isExpression(actual) ? nativeRegExpSource(actual) : undefined;
    if (pattern !== undefined) patterns.push(pattern);
    if (!nested || pattern !== undefined) continue;
    pending.push(...receiverSources(actual, [undefined]));
    if (isIdentifier(actual)) pending.push(...givenBelow(actual, []));
  }
  return [...new Set(patterns)];
}

/** Deep source-written member assignments remain reachable without an arbitrary path-depth cutoff. */
function givenBelow(value: Identifier, path: readonly string[]): readonly Node[] {
  const selected: Node[] = [];
  for (const given of membersGiven(value)) {
    if (
      given.path.length < path.length ||
      path.some((key, index) => given.path[index] !== undefined && given.path[index] !== key)
    )
      continue;
    selected.push(...receiverSources(given.value, given.keys));
  }
  return selected;
}

/** Function-form RegExp of an unchanged pattern and no flags retains its original object. */
export function nativeRegExpSource(expression: Expression): Expression | undefined {
  const seen = new Set<Node>();
  let value = expression;
  let fallback: Expression | undefined;
  while (!seen.has(value)) {
    seen.add(value);
    const source = nativeCallableSource(unwrapped(value)).source;
    if (isRegularExpressionLiteral(source)) return source;
    if (
      (!isCallExpression(source) && !isNewExpression(source)) ||
      !framedNativeConstructor(source.expression, CONSTRUCTORS)
    )
      return fallback;
    if (isNewExpression(source)) return source;
    const [input, flags] = source.arguments;
    if (input === undefined || (flags !== undefined && !quietUndefinedFlags(flags))) return source;
    fallback = source;
    value = input;
  }
  return fallback;
}

/** A flags expression can retain pattern identity when its undefined value is quiet. */
function quietUndefinedFlags(flags: Expression): boolean {
  const { path, source } = nativeCallableSource(flags);
  if (path?.join('.') === 'undefined') return true;
  const value = framedQuietOperand(source);
  return (
    globalPathOf(value)?.join('.') === 'undefined' ||
    (isVoidExpression(value) && framedRunsNoCode(value.expression))
  );
}

/** A function-form RegExp may retain its pattern input whenever flags are not proven defined. */
export function nativeRegExpRetainedInput(expression: Expression): Expression | undefined {
  const source = nativeCallableSource(unwrapped(expression)).source;
  if (!isCallExpression(source) || !framedNativeConstructor(source.expression, CONSTRUCTORS))
    return undefined;
  const [input, flags] = source.arguments;
  if (input === undefined || flags === undefined) return input;
  const value = framedQuietSource(flags);
  if (value === undefined) return input;
  return constantValue(value, initializerOf) === undefined ? input : undefined;
}

/** Local return origins name their own binding rather than a same-spelled renamed export. */
function lexicalValue(source: SourceFile, name: string): Node | undefined {
  const declared = declaredAt(source, name);
  const own = declared?.own;
  if (own !== undefined && (isClassDeclaration(own) || isFunctionDeclaration(own))) return own.name;
  const variable = declared?.variable;
  return variable === undefined
    ? undefined
    : bindingIdentifiers(variable.name).find((each) => each.text === name);
}
