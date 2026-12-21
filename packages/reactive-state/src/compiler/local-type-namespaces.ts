import {
  isBlock,
  isCaseBlock,
  isEnumDeclaration,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isInterfaceDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamespaceImport,
  isSourceFile,
  isTypeAliasDeclaration,
  type ImportEqualsDeclaration,
  type ModuleBlock,
  type ModuleDeclaration,
  type Node,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { isAmbient } from './type-syntax.ts';

/** The local declarations behind a qualified type name, through lexical namespaces alone. */

/**
 * Of each scope, the declarations that merge under each path of names from it (`mergedNamespaces`),
 * read once: `null` where none do, or where the path meets what this reader cannot know.
 */
const MERGES = new WeakMap<Node, Map<string, readonly ModuleDeclaration[] | null>>();

/** Of each list of declarations that merge (`mergedNamespaces`), what their bodies export, read once. */
const EXPORTS = new WeakMap<readonly ModuleDeclaration[], readonly Statement[]>();

/**
 * Of each namespace that merges with none but itself (`mergedNamespaces`), the list of it alone, the
 * same at each read, so that what it exports is read once too (`EXPORTS`).
 */
const ALONE = new WeakMap<ModuleDeclaration, readonly ModuleDeclaration[]>();

/** The namespaces of each name a list of statements declares, and the names an import or an enum binds. */
interface NamedNamespaces {
  readonly namespaces: ReadonlyMap<string, readonly ModuleDeclaration[]>;
  readonly opaque: ReadonlySet<string>;
}

/** Of each scope, what its own statements declare as namespaces (`namedNamespaces`), read once. */
const SCOPE_NAMES = new WeakMap<Node, NamedNamespaces | undefined>();

/** Of each list of declarations that merge, what their bodies export as namespaces, read once. */
const EXPORT_NAMES = new WeakMap<readonly ModuleDeclaration[], NamedNamespaces>();

/**
 * A namespace body's own declarations and the exported declarations of its merged bodies. A
 * private member stays in the body that declares it; ordinary ambient members export implicitly.
 */
export function namespaceStatements(block: ModuleBlock): readonly Statement[] {
  if (!isModuleDeclaration(block.parent)) {
    return block.statements;
  }
  const statements = new Set<Statement>(block.statements);
  for (const statement of mergedExports(block.parent)) {
    statements.add(statement);
  }
  return [...statements];
}

/**
 * What the bodies of the namespaces that merge with `namespace`, itself among them, export: what a
 * body of the name sees of the others', and what `namespace A.B {}` sees of `A`'s — it is the only
 * body `A` has there. Each list of declarations that merge is read once (`EXPORTS`): the same list
 * answers every declaration of it.
 */
export function mergedExports(namespace: ModuleDeclaration): readonly Statement[] {
  const merged = mergedNamespaces(namespace);
  let exported = EXPORTS.get(merged);
  if (exported === undefined) {
    exported = exportedStatements(merged);
    EXPORTS.set(merged, exported);
  }
  return exported;
}

/**
 * The declarations that merge with `namespace`, through its exported enclosing namespace path: of
 * the scope that path starts in and its names, one list, read once (`MERGES`).
 */
function mergedNamespaces(namespace: ModuleDeclaration): readonly ModuleDeclaration[] {
  const members: string[] = [];
  let root = namespace;
  for (
    let parent = enclosingNamespace(root);
    parent !== undefined;
    parent = enclosingNamespace(root)
  ) {
    if (!isIdentifier(root.name) || !exportedNamespace(root)) {
      break;
    }
    members.unshift(root.name.text);
    root = parent;
  }
  if (!isIdentifier(root.name)) {
    return alone(namespace);
  }
  const scope = root.parent;
  let paths = MERGES.get(scope);
  if (paths === undefined) {
    paths = new Map();
    MERGES.set(scope, paths);
  }
  const path = [root.name.text, ...members].join('.');
  let merged = paths.get(path);
  if (merged === undefined) {
    merged = mergedAlong(scope, root.name.text, members) ?? null;
    paths.set(path, merged);
  }
  return merged ?? alone(namespace);
}

/** The list of `namespace` alone, the same at each read (`ALONE`). */
function alone(namespace: ModuleDeclaration): readonly ModuleDeclaration[] {
  let list = ALONE.get(namespace);
  if (list === undefined) {
    list = [namespace];
    ALONE.set(namespace, list);
  }
  return list;
}

/**
 * The declarations that merge as `name` in `scope`, then as each of `members` in turn among what
 * those export; none where a step finds none, or what this reader cannot know.
 */
function mergedAlong(
  scope: Node,
  name: string,
  members: readonly string[],
): readonly ModuleDeclaration[] | undefined {
  if (!SCOPE_NAMES.has(scope)) {
    const statements = directStatementsOf(scope);
    SCOPE_NAMES.set(scope, statements === undefined ? undefined : namedNamespaces(statements));
  }
  const named = SCOPE_NAMES.get(scope);
  let merged = named === undefined ? undefined : namespacesNamed(named, name);
  for (const member of members) {
    if (merged === undefined || merged === null) {
      return undefined;
    }
    let exported = EXPORT_NAMES.get(merged);
    if (exported === undefined) {
      exported = namedNamespaces(exportedStatements(merged));
      EXPORT_NAMES.set(merged, exported);
    }
    merged = namespacesNamed(exported, member);
  }
  return merged ?? undefined;
}

/**
 * What `statements` declare as namespaces, by name, in their order, and the names an import or an
 * enum of them binds, read once of all.
 */
function namedNamespaces(statements: readonly Statement[]): NamedNamespaces {
  const namespaces = new Map<string, ModuleDeclaration[]>();
  const opaque = new Set<string>();
  for (const statement of statements) {
    if (isModuleDeclaration(statement) && isIdentifier(statement.name)) {
      const { text } = statement.name;
      const named = namespaces.get(text);
      if (named === undefined) namespaces.set(text, [statement]);
      else named.push(statement);
    }
    for (const name of opaqueNames(statement)) {
      opaque.add(name);
    }
  }
  return { namespaces, opaque };
}

/**
 * The namespaces `name` names, of what a list of statements declares (`namedNamespaces`): `null`
 * where an import or an enum binds it, none where nothing does.
 */
function namespacesNamed(
  named: NamedNamespaces,
  name: string,
): readonly ModuleDeclaration[] | null | undefined {
  const namespaces = named.namespaces.get(name);
  if (namespaces !== undefined) {
    return namespaces;
  }
  return named.opaque.has(name) ? null : undefined;
}

/** The names a statement binds that hide a namespace's of them: an enum's, an import's. */
function opaqueNames(statement: Statement): readonly string[] {
  if (isEnumDeclaration(statement) || isImportEqualsDeclaration(statement)) {
    return [statement.name.text];
  }
  if (!isImportDeclaration(statement)) {
    return [];
  }
  const clause = statement.importClause;
  const names = clause?.name === undefined ? [] : [clause.name.text];
  const named = clause?.namedBindings;
  if (named === undefined) {
    return names;
  }
  return isNamespaceImport(named)
    ? [...names, named.name.text]
    : [...names, ...named.elements.map((element) => element.name.text)];
}

/** The enclosing namespace of a dotted declaration or one written in another namespace's body. */
function enclosingNamespace(namespace: ModuleDeclaration): ModuleDeclaration | undefined {
  const { parent } = namespace;
  if (isModuleDeclaration(parent)) {
    return isIdentifier(parent.name) ? parent : undefined;
  }
  return isModuleBlock(parent) &&
    isModuleDeclaration(parent.parent) &&
    isIdentifier(parent.parent.name)
    ? parent.parent
    : undefined;
}

/** Whether a nested namespace is visible to the other bodies of its enclosing namespace. */
function exportedNamespace(namespace: ModuleDeclaration): boolean {
  return (
    isModuleDeclaration(namespace.parent) ||
    isAmbient(namespace) ||
    carries(namespace, SyntaxKind.ExportKeyword)
  );
}

/**
 * What the outer namespace of a dotted name holds for the one within it: `A` of `namespace A.B {}`
 * has no body but `B`, and what the bodies of `A` export is in scope there (`mergedExports`); none
 * of another node.
 */
export function dottedStatements(node: Node): readonly Statement[] | undefined {
  return isModuleDeclaration(node) && node.body !== undefined && isModuleDeclaration(node.body)
    ? mergedExports(node)
    : undefined;
}

/** The declarations written directly in one lexical scope. */
function directStatementsOf(node: Node): readonly Statement[] | undefined {
  if (isCaseBlock(node)) {
    return node.clauses.flatMap((clause) => clause.statements);
  }
  return isBlock(node) || isModuleBlock(node) || isSourceFile(node) ? node.statements : undefined;
}

/** The members visible through each namespace's exported name, including dotted declarations. */
function exportedStatements(namespaces: readonly ModuleDeclaration[]): readonly Statement[] {
  return namespaces.flatMap((namespace) => {
    const { body } = namespace;
    if (body === undefined) {
      return [];
    }
    if (isModuleDeclaration(body)) {
      return [body];
    }
    if (!isModuleBlock(body)) {
      return [];
    }
    const ambient = isAmbient(namespace);
    return body.statements.filter((statement) => {
      return (
        carries(statement, SyntaxKind.ExportKeyword) ||
        (ambient && !isImportDeclaration(statement) && !isImportEqualsDeclaration(statement))
      );
    });
  });
}

/** Whether a declaration carries a modifier, where that kind of node can hold modifiers. */
function carries(node: Node, modifier: SyntaxKind): boolean {
  return (
    (node as { readonly modifiers?: readonly Node[] }).modifiers?.some(
      (each) => each.kind === modifier,
    ) === true
  );
}

/** Whether an alias is exported, `export import alias = …`, which makes the namespace emit. */
function isExported(alias: ImportEqualsDeclaration): boolean {
  return alias.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
}

/**
 * Whether a namespace declares a value, as TypeScript emits it: one of types alone — interfaces,
 * aliases, namespaces of them, an alias it does not export, an empty body — emits none, and the
 * name it shares with a value around it is that value's. An ambient namespace's values emit
 * nothing either, but they are what its declaration says exists, so they count here; a scope that
 * names the bindings that run leaves an ambient declaration out (`isAmbient`, `namesOf` of
 * `code-globals.ts`).
 */
export function holdsValues(namespace: ModuleDeclaration): boolean {
  let { body } = namespace;
  while (body !== undefined && isModuleDeclaration(body)) {
    ({ body } = body);
  }
  return (
    body !== undefined &&
    isModuleBlock(body) &&
    body.statements.some((statement) => {
      return !(
        isInterfaceDeclaration(statement) ||
        isTypeAliasDeclaration(statement) ||
        (isExportDeclaration(statement) && statement.isTypeOnly) ||
        (isImportEqualsDeclaration(statement) && !isExported(statement)) ||
        (isModuleDeclaration(statement) && !holdsValues(statement))
      );
    })
  );
}
