import {
  type ArrowFunction,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Node,
  type SourceFile,
  type Statement,
  type VariableDeclaration,
  isBlock,
  isExportAssignment,
  isExportDeclaration,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isNamedExports,
  isSourceFile,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { type FrameDeclaration, frameDeclarationOf } from './framed-bindings.ts';

/**
 * Entry-point classification for `'use server'` callables, route handlers, pages and layouts, plus
 * immutable `const` function-alias resolution within a module.
 */

const HANDLERS = new Set(['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT']);
const ROUTE = /(?:^|[/\\])route\.[cm]?[jt]sx?$/u;
const PAGE = /(?:^|[/\\])(?:page|layout)\.[cm]?[jt]sx?$/u;

type Callable = ArrowFunction | FunctionDeclaration | FunctionExpression;

/** Whether `binding` belongs to a `const` variable declaration list. */
export function isConstVariable(binding: VariableDeclaration): boolean {
  return (
    isVariableDeclarationList(binding.parent) &&
    /^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
  );
}

/** The declaration binding `fn` directly or across wrapper expressions (`as`, `satisfies`, `()`). */
export function callableDeclaration(fn: Callable): FrameDeclaration | undefined {
  if (isFunctionDeclaration(fn)) return fn;
  const { at, parent } = useOf(fn);
  return isVariableDeclaration(parent) && isExpression(at) && parent.initializer === at
    ? parent
    : undefined;
}

/** Whether `callee` resolves directly or through `const` aliases to `declaration`. */
export function resolvesToCallable(callee: Expression, declaration: FrameDeclaration): boolean {
  let current = unwrapped(callee);
  const seen = new Set<Node>();
  while (isIdentifier(current) && !seen.has(current)) {
    seen.add(current);
    const found = frameDeclarationOf(current);
    if (found === declaration) return true;
    if (
      found === undefined ||
      !isVariableDeclaration(found) ||
      !isConstVariable(found) ||
      found.initializer === undefined
    )
      return false;
    current = unwrapped(found.initializer);
  }
  return false;
}

/**
 * Whether the client calls `fn` with what it sends: one of a `'use server'` directive, or an
 * export of a `'use server'` module; an HTTP method a route handler exports; a page's or a
 * layout's default export, or its `generateMetadata`, given the route's params and search params.
 */
export function entryFunction(fn: Callable): boolean {
  const { body } = fn;
  if (body === undefined) return false;
  if (isBlock(body) && directed(body.statements)) return true;
  const exported = exportedNames(fn);
  if (exported.length === 0) return false;
  const source = fn.getSourceFile();
  if (directed(source.statements)) return true;
  if (ROUTE.test(source.fileName)) return exported.some((name) => HANDLERS.has(name));
  return (
    PAGE.test(source.fileName) &&
    exported.some((name) => name === 'default' || name === 'generateMetadata')
  );
}

function directed(statements: readonly Statement[]): boolean {
  for (const statement of statements) {
    if (!isExpressionStatement(statement) || !isStringLiteral(statement.expression)) return false;
    if (statement.expression.text === 'use server') return true;
  }
  return false;
}

/**
 * The names a module exports a function under: as written on its declaration or on an immutable
 * top-level alias of it, past any casts or parentheses wrapping it, or by a later `export default`
 * or `export { … }`.
 */
function exportedNames(fn: Callable): readonly string[] {
  const names = new Set<string>();
  const { at, parent } = useOf(fn);
  if (isExportAssignment(parent) && isExpression(at) && parent.expression === at)
    names.add('default');
  if (isFunctionDeclaration(fn)) {
    const modifiers = holderModifiers(fn);
    if (modifiers.has(SyntaxKind.ExportKeyword) && modifiers.has(SyntaxKind.DefaultKeyword))
      names.add('default');
  }
  const root = topLevelDeclaration(fn, at, parent);
  if (root === undefined) return [...names];
  const source = fn.getSourceFile();
  const aliases = topLevelAliases(source, root);
  const locals = new Set<string>();
  for (const decl of aliases) {
    const local = nameText(decl.name);
    if (local !== undefined) locals.add(local);
    addDeclaredExport(decl, local, names);
  }
  const exportedLater = laterExports(source.statements, locals);
  for (const exported of exportedLater) names.add(exported);
  return [...names];
}

function topLevelDeclaration(fn: Callable, at: Node, parent: Node): FrameDeclaration | undefined {
  if (isFunctionDeclaration(fn)) return isSourceFile(fn.parent) ? fn : undefined;
  if (!isVariableDeclaration(parent) || !isExpression(at) || parent.initializer !== at)
    return undefined;
  const holder = parent.parent.parent;
  return isVariableStatement(holder) && isSourceFile(holder.parent) ? parent : undefined;
}

function topLevelAliases(
  source: SourceFile,
  root: FrameDeclaration,
): ReadonlySet<FrameDeclaration> {
  const aliases = new Set<FrameDeclaration>([root]);
  let changed = true;
  while (changed) changed = extendTopLevelAliases(source.statements, aliases);
  return aliases;
}

function extendTopLevelAliases(
  statements: readonly Statement[],
  aliases: Set<FrameDeclaration>,
): boolean {
  let added = false;
  for (const statement of statements) {
    if (!isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (aliases.has(decl) || !isConstVariable(decl) || decl.initializer === undefined) continue;
      const init = unwrapped(decl.initializer);
      const target = isIdentifier(init) ? frameDeclarationOf(init) : undefined;
      if (target !== undefined && aliases.has(target)) {
        aliases.add(decl);
        added = true;
      }
    }
  }
  return added;
}

function addDeclaredExport(
  decl: FrameDeclaration,
  local: string | undefined,
  names: Set<string>,
): void {
  const holder = isFunctionDeclaration(decl) ? decl : decl.parent.parent;
  const modifiers = holderModifiers(holder);
  if (!modifiers.has(SyntaxKind.ExportKeyword)) return;
  const written = modifiers.has(SyntaxKind.DefaultKeyword) ? 'default' : local;
  if (written !== undefined) names.add(written);
}

function holderModifiers(holder: Node | undefined): ReadonlySet<SyntaxKind> {
  if (holder === undefined || (!isFunctionDeclaration(holder) && !isVariableStatement(holder)))
    return new Set();
  return new Set((holder.modifiers ?? []).map((each) => each.kind));
}

/** What `export default local` and `export { local as name }` export top-level names under. */
function laterExports(
  statements: readonly Statement[],
  locals: ReadonlySet<string>,
): readonly string[] {
  return statements.flatMap((statement) => {
    if (isExportAssignment(statement)) {
      const target = nameText(unwrapped(statement.expression));
      return target !== undefined && locals.has(target) ? ['default'] : [];
    }
    if (
      !isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      statement.moduleSpecifier !== undefined
    )
      return [];
    const clause = statement.exportClause;
    if (clause === undefined || !isNamedExports(clause)) return [];
    return clause.elements
      .filter((each) => !each.isTypeOnly && locals.has((each.propertyName ?? each.name).text))
      .map((each) => each.name.text);
  });
}

function nameText(node: Node | undefined): string | undefined {
  if (node === undefined || !isIdentifier(node)) return undefined;
  return node.text;
}
