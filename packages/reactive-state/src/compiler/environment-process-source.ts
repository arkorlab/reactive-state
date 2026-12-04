import {
  type CallExpression,
  type Expression,
  type Identifier,
  type ImportSpecifier,
  type Node,
  type ObjectLiteralElementLike,
  type SourceFile,
  SyntaxKind,
  isArrayLiteralExpression,
  isCallExpression,
  isClassExpression,
  isConditionalExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isExternalModuleReference,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isNamedImports,
  isNamespaceImport,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isSourceFile,
  isStringLiteral,
  isVariableDeclaration,
  isVariableStatement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { WriteReading } from './cross-write-types.ts';
import { environmentConstructedProxySources } from './environment-proxy-construction.ts';
import { environmentRevocableSources } from './environment-revocable-source.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedKeyNames } from './framed-keys.ts';
import { framedLogicalValues } from './framed-native-logical-values.ts';
import { framedCondition } from './framed-sources.ts';
import { framedCallReturns } from './framed-values.ts';
import { nativeImportedReturns } from './native-imported-returns.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { reflectedRead } from './render-intl-reflections.ts';
import { regexpProxySource } from './render-regexp-proxy-source.ts';

type NativeOrigin = 'environment' | 'process';
type Origin = NativeOrigin | 'namespace';
const IMPORTS = new WeakMap<SourceFile, ReadonlyMap<string, Origin>>();

const LIMIT = 2048;

interface SourceReading {
  readonly value: Expression;
  readonly keys: readonly string[];
}

interface SourceContext {
  readonly wanted: NativeOrigin | undefined;
  readonly pending: SourceReading[];
  readonly resolver: WriteReading | undefined;
}

/** Native process imports and synchronous source returns retain their original identity and scope. */
export function environmentProcessSource(
  expression: Expression,
  wanted?: NativeOrigin,
  resolver?: WriteReading,
): NativeOrigin | undefined {
  const pending: SourceReading[] = [{ value: expression, keys: [] }];
  const seen = new Map<Node, Set<string>>();
  let visits = 0;
  while (pending.length > 0) {
    if (visits >= LIMIT) return wanted ?? 'environment';
    visits += 1;
    const reading = pending.pop();
    if (reading === undefined) break;
    const value = unwrapped(reading.value);
    const key = JSON.stringify(reading.keys);
    const paths = seen.get(value) ?? new Set<string>();
    if (paths.has(key)) continue;
    paths.add(key);
    seen.set(value, paths);
    const origin = advanceSource(value, reading.keys, { wanted, pending, resolver });
    if (origin !== undefined) return origin;
  }
  return undefined;
}

/** Every original source branch retains the selected keys from its own call site. */
function advanceSource(
  value: Expression,
  path: readonly string[],
  context: SourceContext,
): NativeOrigin | undefined {
  const { wanted, pending } = context;
  const original = nativeOrigin(value);
  if (original !== undefined) return matchingOrigin(selectedOrigin(original, path), wanted);
  const keys = [...path];
  if (keys.length > 0 && (isObjectLiteralExpression(value) || isArrayLiteralExpression(value)))
    return enqueueSelections(framedSelectedValues(value, keys, value), pending, wanted);
  const next = selectedSources(value, keys);
  if (next === null) return wanted ?? 'environment';
  if (next !== undefined) return enqueueSelections(next, pending, wanted);
  const branches = branchSources(value);
  if (branches === null) return wanted ?? 'environment';
  if (branches !== undefined) {
    if (pending.length + branches.length > LIMIT) return wanted ?? 'environment';
    for (const answer of branches) pending.push({ value: answer, keys });
    return undefined;
  }
  if (isCallExpression(value)) return advanceCall(value, keys, context);
  return isIdentifier(value) ? advanceIdentifier(value, keys, wanted, pending) : undefined;
}

/** Original local and imported return candidates retain the same bounded worklist. */
function advanceCall(
  value: CallExpression,
  keys: readonly string[],
  context: SourceContext,
): NativeOrigin | undefined {
  const { wanted = 'environment', pending, resolver } = context;
  const proxies = environmentRevocableSources(value, keys);
  const constructed = environmentConstructedProxySources(value, keys);
  const returns = framedCallReturns(value, frameDeclarationOf) ?? [];
  const selectedReturns = selectedCallReturns(value, keys);
  const imports = nativeImportedReturns(value, keys, resolver);
  if (
    proxies === undefined ||
    constructed === undefined ||
    imports === undefined ||
    selectedReturns === undefined ||
    pending.length +
      returns.length +
      selectedReturns.length +
      imports.length +
      proxies.length +
      constructed.length >
      LIMIT
  )
    return wanted;
  for (const answer of returns) pending.push({ value: answer, keys });
  pending.push(...selectedReturns, ...imports, ...proxies, ...constructed);
  return undefined;
}

/** Select each original return prefix before projecting lexical formals to actuals. */
function selectedCallReturns(
  call: CallExpression,
  keys: readonly string[],
): readonly SourceReading[] | undefined {
  if (keys.length > LIMIT) return undefined;
  const found: SourceReading[] = [];
  for (let end = 1; end <= keys.length; end += 1) {
    const prefix = keys.slice(0, end);
    const values =
      framedCallReturns(call, frameDeclarationOf, (answer) => {
        const selected = framedSelectedValues(answer, prefix, answer);
        return selected.filter((each) => each.keys.length === 0).map((each) => each.value);
      }) ?? [];
    if (found.length + values.length > LIMIT) return undefined;
    for (const value of values) found.push({ value, keys: keys.slice(end) });
  }
  return found;
}

/** Selected source paths share the original worklist's fail-closed bound. */
function enqueueSelections(
  selected: readonly SourceReading[],
  pending: SourceReading[],
  wanted: NativeOrigin = 'environment',
): NativeOrigin | undefined {
  if (pending.length + selected.length > LIMIT) return wanted;
  pending.push(...selected);
  return undefined;
}

/** Original proxy targets and reachable branches retain their input sources. */
function branchSources(value: Expression): readonly Expression[] | null | undefined {
  const proxy = regexpProxySource(value);
  if (proxy !== undefined) return proxy;
  if (!isConditionalExpression(value)) return framedLogicalValues(value);
  const condition = framedCondition(value.condition);
  return condition === undefined
    ? [value.whenTrue, value.whenFalse]
    : [condition ? value.whenTrue : value.whenFalse];
}

/** A local initializer or a native process import is resolved at the original identifier. */
function advanceIdentifier(
  value: Identifier,
  keys: readonly string[],
  wanted: NativeOrigin | undefined,
  pending: SourceReading[],
): NativeOrigin | undefined {
  const selected = frameBindingOf(value);
  if (selected === undefined) return matchingOrigin(importedIdentifier(value, keys), wanted);
  const initial = constantBindingSource(selected.binding);
  if (initial !== undefined) pending.push({ value: initial, keys: [...selected.keys, ...keys] });
  return undefined;
}

/** A different native origin does not hide a later matching return alternative. */
function matchingOrigin(
  origin: NativeOrigin | undefined,
  wanted: NativeOrigin | undefined,
): NativeOrigin | undefined {
  return origin !== undefined && (wanted === undefined || origin === wanted) ? origin : undefined;
}

/** A member or native reflective selection keeps its original source node and key. */
function selectedSources(
  value: Expression,
  keys: readonly string[],
): readonly SourceReading[] | null | undefined {
  const reflected = reflectedEnvironmentSources(value, keys);
  if (reflected !== undefined) return reflected;
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return undefined;
  const key = frameMemberName(value);
  if (key === undefined) return undefined;
  return [{ value: value.expression, keys: [key, ...keys] }];
}

/** A native reflective selection keeps original finite keys and known possible written members. */
function reflectedEnvironmentSources(
  value: Expression,
  keys: readonly string[],
): readonly SourceReading[] | null | undefined {
  const read = reflectedRead(value);
  if (read?.key === undefined) return undefined;
  const names = framedKeyNames(read.key);
  const selected: SourceReading[] = (names ?? ['env', 'proxy']).map((name) => {
    const source: SourceReading = { value: read.target, keys: [name, ...keys] };
    return source;
  });
  const written = plainWrittenContainer(read.target);
  if (written === null) return null;
  if (!written) return selected;
  const members =
    names === undefined
      ? framedSelectedMembers(read.target, [], value)
      : names.flatMap((name) => framedSelectedValues(read.target, [name], value));
  if (selected.length + members.length > LIMIT) return null;
  selected.push(
    ...members.map((member) => ({ value: member.value, keys: [...member.keys, ...keys] })),
  );
  return selected;
}

/** Follow only original const aliases to plain data containers, never an opaque environment itself. */
function plainWrittenContainer(target: Expression): boolean | null {
  let value = unwrapped(target);
  const seen = new Set<Node>();
  while (isIdentifier(value)) {
    if (seen.has(value)) return false;
    if (seen.size >= LIMIT) return null;
    seen.add(value);
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0) return false;
    const initial = constantBindingSource(selected.binding);
    if (initial === undefined) return false;
    value = unwrapped(initial);
  }
  if (isArrayLiteralExpression(value)) return !value.elements.some((item) => isSpreadElement(item));
  return (
    isObjectLiteralExpression(value) &&
    value.properties.every((property) => plainDataProperty(property))
  );
}

/** Opaque spreads and non-null prototype setters are not an own-data proof. */
function plainDataProperty(property: ObjectLiteralElementLike): boolean {
  if (isShorthandPropertyAssignment(property)) return true;
  if (!isPropertyAssignment(property) || isComputedPropertyName(property.name)) return false;
  const prototype =
    (isIdentifier(property.name) || isStringLiteral(property.name)) &&
    property.name.text === '__proto__';
  return !prototype || unwrapped(property.initializer).kind === SyntaxKind.NullKeyword;
}

/** Existing native globals keep their source identity and current alias proof. */
function nativeOrigin(expression: Expression): NativeOrigin | undefined {
  const path = nativeCallableSource(expression).path?.join('.');
  if (path === 'process.env') return 'environment';
  return path === 'process' ? 'process' : undefined;
}

/** Only a written const binding can preserve the original imported value. */
function constantBindingSource(binding: Node): Expression | undefined {
  if (!isVariableDeclaration(binding) || binding.initializer === undefined) return undefined;
  const statement = binding.parent.parent;
  return isVariableStatement(statement) && /^const\b/u.test(statement.declarationList.getText())
    ? binding.initializer
    : undefined;
}

/** An import is used only when no nearer lexical declaration shadows it. */
function importedIdentifier(name: Identifier, keys: readonly string[]): NativeOrigin | undefined {
  if (frameDeclarationOf(name) !== undefined || selfShadow(name)) return undefined;
  return selectedOrigin(importedOrigins(name.getSourceFile()).get(name.text), keys);
}

/** Named function or class expressions shadow matching module imports in their own body. */
function selfShadow(name: Identifier): boolean {
  for (let at = name.parent; !isSourceFile(at); at = at.parent) {
    if ((isFunctionExpression(at) || isClassExpression(at)) && at.name?.text === name.text)
      return true;
  }
  return false;
}

/** Runtime imports only: namespaces contain env, while only the default itself is process. */
function importedOrigins(source: SourceFile): ReadonlyMap<string, Origin> {
  const known = IMPORTS.get(source);
  if (known !== undefined) return known;
  const found = new Map<string, Origin>();
  for (const statement of source.statements) collectImport(statement, found);
  IMPORTS.set(source, found);
  return found;
}

/** Only value-bearing imports from Node's process builtin provide native identities. */
function collectImport(statement: Node, found: Map<string, Origin>): void {
  if (isImportEqualsDeclaration(statement)) {
    const reference = statement.moduleReference;
    if (
      !statement.isTypeOnly &&
      isExternalModuleReference(reference) &&
      isStringLiteral(reference.expression) &&
      ['node:process', 'process'].includes(reference.expression.text)
    )
      found.set(statement.name.text, 'process');
    return;
  }
  if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) return;
  const module = statement.moduleSpecifier.text;
  if (module !== 'process' && module !== 'node:process') return;
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) return;
  if (clause.name !== undefined) found.set(clause.name.text, 'process');
  const bindings = clause.namedBindings;
  if (bindings === undefined) return;
  if (isNamespaceImport(bindings)) found.set(bindings.name.text, 'namespace');
  else if (isNamedImports(bindings)) collectNamedImports(bindings.elements, found);
}

/** A type-only specifier cannot supply a runtime environment identity. */
function collectNamedImports(
  elements: readonly ImportSpecifier[],
  found: Map<string, Origin>,
): void {
  for (const each of elements) {
    if (each.isTypeOnly) continue;
    const exported = (each.propertyName ?? each.name).text;
    if (exported === 'env') found.set(each.name.text, 'environment');
    else if (exported === 'default') found.set(each.name.text, 'process');
  }
}

/** Member selections do not treat a module namespace itself as the process object. */
function selectedOrigin(
  origin: Origin | undefined,
  keys: readonly string[],
): NativeOrigin | undefined {
  if (origin === 'environment') return keys.length === 0 ? 'environment' : undefined;
  if (origin === 'process') {
    if (keys.length === 0) return 'process';
    return keys.length === 1 && keys[0] === 'env' ? 'environment' : undefined;
  }
  return origin === 'namespace' ? namespaceOrigin(keys) : undefined;
}

/** A namespace's default is process; its env export is the environment itself. */
function namespaceOrigin(keys: readonly string[]): NativeOrigin | undefined {
  if (keys.length === 1 && keys[0] === 'default') return 'process';
  if (keys.length === 1 && keys[0] === 'env') return 'environment';
  return keys.length === 2 && keys[0] === 'default' && keys[1] === 'env'
    ? 'environment'
    : undefined;
}
