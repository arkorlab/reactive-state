import {
  type EntityName,
  type ImportEqualsDeclaration,
  isClassDeclaration,
  isEnumDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isExternalModuleReference,
  isImportDeclaration,
  isQualifiedName,
  isImportEqualsDeclaration,
  isInterfaceDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isSourceFile,
  isTypeAliasDeclaration,
  isVariableStatement,
  type ModuleBlock,
  type ModuleDeclaration,
  type Node,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import {
  bodyNamed,
  type Declaring,
  declaringOf,
  exposed,
  exposedContents,
  exposedNamed,
  keep,
  membersNamed,
  mergedDeclarations,
  ownDeclaring,
  statementsOf,
} from './namespace-merges.ts';
import { bindingIdentifiers } from './scope.ts';

/**
 * What each name that the declarations of a namespace export, or an `import … =` alias gives, is: a
 * value, a type alone, or what the file cannot tell — of the merges `namespace-merges.ts` reads.
 */

/** The names the namespaces that merge with a namespace export (`exportedElsewhere`), by it. */
const EXPORTED = new WeakMap<ModuleDeclaration, ReadonlyMap<string, Known>>();

/** What each `import … =` alias gives (`aliasMeaning`), by it. */
const MEANINGS = new WeakMap<ImportEqualsDeclaration, Meaning>();

/** Of each scope but a namespace's body, what its statements declare (`scopeDeclaring`). */
const SCOPES = new WeakMap<Node, Declaring | undefined>();

/**
 * Of each list of declarations an alias's name meets, of no alias among them, the namespaces they
 * are (`namespacesOf`), read once: `null` of none it knows.
 */
const NAMESPACES = new WeakMap<readonly Statement[], readonly ModuleDeclaration[] | null>();

/** What a name given by an alias is: a value, a type alone, or what the file cannot tell. */
export type Meaning = 'value' | 'type' | 'unknown';

/** What a name that may be a value is: one, or what the file cannot tell. */
export type Known = Exclude<Meaning, 'type'>;

/**
 * What the namespaces that merge with `namespace`, its other declarations, export as `name`: a
 * value — a variable, a function, a class, an enum, a namespace of a value, an alias of a value, or
 * a dotted namespace's own name, `B` of `namespace A.B` — so that a bare `name` within its body is
 * `N.name`, before any binding around it; `unknown` for an alias of what the file does not declare,
 * which may be one; none otherwise. The names are gathered once (`EXPORTED`), for every name
 * looked up in the namespace.
 */
export function exportedElsewhere(
  namespace: ModuleDeclaration,
  within: Node,
  name: string,
): Known | undefined {
  // Of what is within its body, a block or the dotted namespace that is it, and nothing beside.
  if (!isModuleBlock(within) && !isModuleDeclaration(within)) return undefined;
  let names = EXPORTED.get(namespace);
  if (names === undefined) {
    names = exportedNames(namespace);
    EXPORTED.set(namespace, names);
  }
  return names.get(name);
}

/** The names the declarations that merge with `namespace` export, each as what it is there. */
function exportedNames(namespace: ModuleDeclaration): ReadonlyMap<string, Known> {
  const names = new Map<string, Known>();
  const entries = mergedDeclarations(namespace).flatMap((each) =>
    exposedContents(each).flatMap((statement) => valueNames(statement)),
  );
  for (const [name, meaning] of entries) {
    if (names.get(name) !== 'value') names.set(name, meaning);
  }
  return names;
}

/** The names of the values a statement declares: variables, functions, classes, enums, namespaces. */
function valueNames(statement: Statement): readonly (readonly [string, Known])[] {
  if (isVariableStatement(statement)) {
    return statement.declarationList.declarations
      .flatMap((declaration) => bindingIdentifiers(declaration.name))
      .map((bound): readonly [string, Known] => [bound.text, 'value']);
  }
  if (isFunctionDeclaration(statement) || isClassDeclaration(statement)) {
    return statement.name === undefined ? [] : [[statement.name.text, 'value']];
  }
  const bound = boundName(statement);
  return bound === undefined || bound[1] === 'type' ? [] : [[bound[0], bound[1]]];
}

/**
 * The name an enum, a namespace or an `import … =` alias of a value gives; none of another
 * statement, of a module the code names by text (`declare module 'x'`), of a namespace of types
 * alone, or of an alias of a type. An alias of what the file does not declare is read as a value.
 */
export function valueName(statement: Statement): string | undefined {
  const bound = boundName(statement);
  return bound === undefined || bound[1] === 'type' ? undefined : bound[0];
}

/** The name an enum, a namespace or an alias gives, and what it is there. */
function boundName(statement: Statement): readonly [string, Meaning] | undefined {
  if (isEnumDeclaration(statement)) return [statement.name.text, 'value'];
  if (isModuleDeclaration(statement)) {
    return isIdentifier(statement.name)
      ? [statement.name.text, instantiated(statement) ? 'value' : 'type']
      : undefined;
  }
  return isImportEqualsDeclaration(statement)
    ? [statement.name.text, aliasMeaning(statement)]
    : undefined;
}

/**
 * Whether a namespace holds a value: one of interfaces, type aliases, namespaces of those and
 * `import … =` aliases that are not exported, alone, or of nothing, is erased with the types, and a
 * bare reference passes it to the name around it.
 */
export function instantiated(namespace: ModuleDeclaration): boolean {
  let { body } = namespace;
  while (body !== undefined && isModuleDeclaration(body)) {
    ({ body } = body);
  }
  if (body === undefined) return true;
  return (
    !isModuleBlock(body) ||
    body.statements.some((statement) => {
      return !(
        isInterfaceDeclaration(statement) ||
        isTypeAliasDeclaration(statement) ||
        (isImportEqualsDeclaration(statement) && !isExported(statement)) ||
        (isModuleDeclaration(statement) && !instantiated(statement))
      );
    })
  );
}

/** Whether an `import … =` alias is exported, which makes it a member of the namespace. */
function isExported(alias: ImportEqualsDeclaration): boolean {
  return alias.modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true;
}

/**
 * What the alias `import X = Q` is. A name `Q` that a variable, a function, a class, an enum or a
 * namespace of values gives, or a module the code requires, is a value; an interface, a type alias
 * or a namespace of types alone is a type, which a bare reference passes by to the name around it.
 * What the file does not declare — an import, a global — is unknown, as is an enum member:
 * TypeScript emits no member for an exported alias of one, so what a bare name reaches is not what
 * the alias says. Each is told once (`MEANINGS`).
 */
export function aliasMeaning(alias: ImportEqualsDeclaration): Meaning {
  let meaning = MEANINGS.get(alias);
  if (meaning === undefined) {
    meaning = meaningOf(alias, []);
    MEANINGS.set(alias, meaning);
  }
  return meaning;
}

/** What `alias` is, `following` the aliases on the way to it: one of them again is unknown. */
function meaningOf(alias: ImportEqualsDeclaration, following: readonly Statement[]): Meaning {
  if (alias.isTypeOnly) return 'type';
  if (isExternalModuleReference(alias.moduleReference)) return 'value';
  const targets = entityTargets(alias.moduleReference, alias, [...following, alias]);
  const meanings = targets?.map((target) => meaningOfTarget(target, [...following, alias]));
  if (meanings === undefined || meanings.length === 0) return 'unknown';
  if (meanings.includes('value')) return 'value';
  return meanings.includes('unknown') ? 'unknown' : 'type';
}

/** What a declaration that an alias names gives. */
function meaningOfTarget(target: Statement, following: readonly Statement[]): Meaning {
  if (isImportEqualsDeclaration(target)) {
    return following.includes(target) ? 'unknown' : meaningOf(target, following);
  }
  if (isInterfaceDeclaration(target) || isTypeAliasDeclaration(target)) return 'type';
  if (isModuleDeclaration(target)) return instantiated(target) ? 'value' : 'type';
  const known =
    isVariableStatement(target) ||
    isFunctionDeclaration(target) ||
    isClassDeclaration(target) ||
    isEnumDeclaration(target);
  return known ? 'value' : 'unknown';
}

/**
 * The declarations the entity name of an alias names, the last of its parts among what the one
 * before exports; none where the file does not tell.
 */
function entityTargets(
  name: EntityName,
  alias: ImportEqualsDeclaration,
  following: readonly Statement[],
): readonly Statement[] | undefined {
  const parts: { readonly text: string }[] = [];
  let at = name;
  while (isQualifiedName(at)) {
    parts.unshift(at.right);
    at = at.left;
  }
  parts.unshift(at);
  let targets = lexicalDeclarations(alias, parts[0]?.text ?? '');
  for (const [index, part] of parts.entries()) {
    if (index === 0) continue;
    if (targets === undefined) return undefined;
    const namespaces = namespacesOf(targets, following);
    if (namespaces === undefined) return undefined;
    // What the namespaces expose as the part, each once.
    const members = new Set(exposedNamed(namespaces, part.text));
    const isLast = index === parts.length - 1;
    targets = [...members].filter((member) => isLast || isNamespaceLike(member));
  }
  return targets;
}

/**
 * The namespaces that `targets` are, through the aliases among them; none if one is not known. The
 * declarations beside a namespace that merge with it, a class or a function, have none of their own.
 * Of a list of no alias, which `following` does not change, read once (`NAMESPACES`).
 */
function namespacesOf(
  targets: readonly Statement[],
  following: readonly Statement[],
): readonly ModuleDeclaration[] | undefined {
  const known = NAMESPACES.get(targets);
  if (known !== undefined) {
    // Read again, `targets` is a list kept itself, and so is what it answers.
    if (known !== null) keep(known);
    return known ?? undefined;
  }
  const namespaces = namespacesAmong(targets, following);
  if (targets.every((target) => !isImportEqualsDeclaration(target))) {
    NAMESPACES.set(targets, namespaces ?? null);
  }
  return namespaces;
}

/** What `namespacesOf` answers of `targets`, read anew. */
function namespacesAmong(
  targets: readonly Statement[],
  following: readonly Statement[],
): readonly ModuleDeclaration[] | undefined {
  const namespaces: ModuleDeclaration[] = [];
  for (const target of targets) {
    if (isModuleDeclaration(target)) {
      namespaces.push(target);
    } else if (isImportEqualsDeclaration(target) && !following.includes(target)) {
      if (target.isTypeOnly || isExternalModuleReference(target.moduleReference)) return undefined;
      const behind = entityTargets(target.moduleReference, target, [...following, target]);
      const inner = behind === undefined ? undefined : namespacesOf(behind, [...following, target]);
      if (inner === undefined) return undefined;
      namespaces.push(...inner);
    } else if (isImportEqualsDeclaration(target) || isImportDeclaration(target)) {
      return undefined;
    }
    // A class, a function, an enum or a type that a namespace merges with has no namespace to add.
  }
  return namespaces;
}

/**
 * The declarations of `name` in the nearest scope around `from`, an alias, that has a namespace, an
 * enum, an alias or an import of it, among what the scope holds and the other bodies of its
 * namespace export: all of them, a class or a function that a namespace merges with too, but the
 * alias itself — which is among them only where `name` is its own, so that a list of them is kept
 * as it is read (`NAMESPACES`).
 */
function lexicalDeclarations(
  from: ImportEqualsDeclaration,
  name: string,
): readonly Statement[] | undefined {
  const isOwn = from.name.text === name;
  let within: Node = from;
  for (let at: Node = from.parent; ; within = at, at = at.parent) {
    let statements: readonly Statement[] | undefined;
    if (isModuleBlock(at)) statements = bodyDeclarations(at, name);
    else if (isModuleDeclaration(at)) {
      statements = isModuleDeclaration(within) ? membersNamed(at, name) : undefined;
    } else statements = scopeDeclaring(at)?.get(name);
    const found = isOwn ? statements?.filter((statement) => statement !== from) : statements;
    if (found?.some((statement) => isNamespaceLike(statement)) === true) return found;
    if (isSourceFile(at)) return undefined;
  }
}

/**
 * What a namespace's body holds under `name`, as the name of a namespace: the declarations of its
 * own that it keeps private if one of them is a namespace, an enum, an alias or an import — they
 * shadow what the other bodies export under the name — and else what the bodies export, its own
 * among them.
 */
function bodyDeclarations(block: ModuleBlock, name: string): readonly Statement[] {
  const own = ownDeclaring(block).get(name) ?? [];
  const kept = own.filter((statement) => !exposed(statement));
  if (kept.some((statement) => isNamespaceLike(statement))) return kept;
  return bodyNamed(block, name).filter(
    (statement) => exposed(statement) || statement.parent !== block,
  );
}

/** What a scope that is no namespace's body declares (`statementsOf`), read once: none of another node. */
function scopeDeclaring(scope: Node): Declaring | undefined {
  if (!SCOPES.has(scope)) {
    const statements = statementsOf(scope);
    SCOPES.set(scope, statements === undefined ? undefined : declaringOf(statements));
  }
  return SCOPES.get(scope);
}

/** Whether a declaration can have members to name: a namespace, an enum, an alias or an import. */
function isNamespaceLike(statement: Statement): boolean {
  return (
    isModuleDeclaration(statement) ||
    isEnumDeclaration(statement) ||
    isImportEqualsDeclaration(statement) ||
    isImportDeclaration(statement)
  );
}
