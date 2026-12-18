import {
  type EnumDeclaration,
  type EnumMember,
  isBlock,
  isCaseBlock,
  isCaseClause,
  isClassDeclaration,
  isDefaultClause,
  isEnumDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isNamespaceImport,
  isImportEqualsDeclaration,
  isInterfaceDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isSourceFile,
  isStringLiteral,
  isTypeAliasDeclaration,
  isVariableStatement,
  type ModuleBlock,
  type ModuleDeclaration,
  type Node,
  NodeFlags,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { mergedExports } from './local-type-namespaces.ts';
import { bindingIdentifiers } from './scope.ts';

/**
 * How namespaces and enums merge their declarations, and what each body of a namespace reads of its
 * merge; `namespace-meanings.ts` tells what each name they bind is.
 */

/** The names of the members of each enum and of those merged with it (`hasEnumMember`), by the enum. */
const MEMBERS = new WeakMap<EnumDeclaration, ReadonlySet<string>>();

/** What a list of statements declares, by name, in their order: of each scope, read once. */
export type Declaring = ReadonlyMap<string, readonly Statement[]>;

/** Of each namespace's body, what its own statements declare (`bodyNamed`). */
const OWN = new WeakMap<ModuleBlock, Declaring>();

/**
 * Of each list of what the bodies of a namespace export (`mergedExports`, one list a merge), what
 * it declares (`bodyNamed`): read once of the merge, not once of each body.
 */
const EXPORTS = new WeakMap<readonly Statement[], Declaring>();

/** Of each namespace's body, the nodes about it, up to the file (`shown`). */
const AROUND = new WeakMap<ModuleBlock, ReadonlySet<Node>>();

/**
 * Of each scope, the namespaces of each name its statements declare: the merge of a name that stays
 * in it (`sharedMerge`), and of a body, its own of the merge its namespace's bodies share
 * (`bodyMergeOf`).
 */
const MERGING = new WeakMap<Node, Map<string, readonly ModuleDeclaration[]>>();

/**
 * Of each index of what the bodies of a merge export (`EXPORTS`), the namespaces of each name among
 * it (`groupNamed`): of the merge and the name, one list for every body of the merge, which reads
 * its own beside it at each lookup (`membersNamed`).
 */
const GROUPS = new WeakMap<Declaring, Map<string, readonly ModuleDeclaration[]>>();

/** Of each namespace that merges with none but itself, the list of it alone (`alone`). */
const ALONE = new WeakMap<ModuleDeclaration, readonly ModuleDeclaration[]>();

/**
 * The lists of namespaces each read once and kept (`remembered`, `alone`), or read again of the same
 * list of declarations (`namespacesOf`), whose index of what they expose may be kept too
 * (`exposedNamed`): a list made anew at each read is not.
 */
const KEPT = new WeakSet<readonly ModuleDeclaration[]>();

/** Of each namespace, what its body exposes declares (`exposingOf`), read once. */
const EXPOSING = new WeakMap<ModuleDeclaration, Declaring>();

/**
 * Of each list of namespaces kept — those that merge (`mergedDeclarations`), or a body's own of a
 * merge and the merge's one list of its name (`bodyMergeOf`) — the namespaces of each name what they
 * expose declares (`innerNamed`): the inner part of a dotted name, and those that merge with it.
 */
const INNER = new WeakMap<
  readonly ModuleDeclaration[],
  Map<string, readonly ModuleDeclaration[]>
>();

/**
 * Of each list of namespaces kept — those that merge (`mergedDeclarations`), the merge's one list of
 * a name that each of its bodies reads beside its own (`bodyMergeOf`), or those an alias's name goes
 * through (`entityTargets`) — what their bodies expose declares (`exposedDeclaring`): read once of
 * the list, which every declaration of the merge, and every alias of the name, shares; of no one
 * body's list.
 */
const MERGED = new WeakMap<readonly ModuleDeclaration[], Declaring>();

/**
 * Whether an enum, or one merged with it, has a member named `name`: within their initializers the
 * bare name is that member, before any binding around them. The names are gathered once
 * (`MEMBERS`), for every name looked up within the enum.
 */
export function hasEnumMember(enumeration: EnumDeclaration, name: string): boolean {
  let names = MEMBERS.get(enumeration);
  if (names === undefined) {
    names = new Set(
      mergedEnums(enumeration).flatMap((each) =>
        each.members.flatMap((member) => memberText(member)),
      ),
    );
    MEMBERS.set(enumeration, names);
  }
  return names.has(name);
}

/** The name a member gives by an identifier or by text; none of another. */
function memberText(member: EnumMember): readonly string[] {
  return isIdentifier(member.name) || isStringLiteral(member.name) ? [member.name.text] : [];
}

/**
 * The enums that merge with `enumeration`, itself among them: those of its name in its scope and,
 * where the other bodies of its namespace see it, exported or ambient, those they export
 * (`namespaceStatements`); one that is private to its body merges with its own scope's alone.
 */
function mergedEnums(enumeration: EnumDeclaration): readonly EnumDeclaration[] {
  const { parent } = enumeration;
  const scope = isCaseClause(parent) || isDefaultClause(parent) ? parent.parent : parent;
  const merging = isModuleBlock(scope) && exposed(enumeration);
  const statements = merging ? bodyNamed(scope, enumeration.name.text) : statementsOf(scope);
  return (statements ?? [enumeration]).flatMap((statement) => {
    return isEnumDeclaration(statement) && statement.name.text === enumeration.name.text
      ? [statement]
      : [];
  });
}

/**
 * The declarations that merge with `namespace`, itself among them: those of its name among what
 * its scope holds — among what the other bodies of the namespace around it export too
 * (`namespaceStatements`), where it is exported or ambient; one that is private stays in its
 * body — and, for the inner part of a dotted namespace, among what the declarations that merge with
 * its outer part expose.
 */
export function mergedDeclarations(namespace: ModuleDeclaration): readonly ModuleDeclaration[] {
  const shared = sharedMerge(namespace);
  if (shared !== undefined) return shared;
  // A body's, read whole and anew: of what a namespace exports elsewhere (`exportedNames`), once.
  const merge = bodyMergeOf(namespace);
  if (merge === undefined) return [namespace];
  return [...merge.own, ...merge.shared.filter((each) => reads(merge, each))];
}

/**
 * The declarations that merge with `namespace`, where every body that reads them reads the same
 * list, read once: of a scope's name (`MERGING`), of the inner part of a dotted name of such a list
 * (`INNER`), of a namespace alone (`alone`); none of an exported namespace of a body, nor of a dotted
 * name within one, whose bodies each read the merge with their own first (`membersNamed`).
 */
function sharedMerge(namespace: ModuleDeclaration): readonly ModuleDeclaration[] | undefined {
  const { name, parent } = namespace;
  if (!isIdentifier(name)) return alone(namespace);
  const text = name.text;
  if (isModuleDeclaration(parent)) {
    const outer = sharedMerge(parent);
    return outer === undefined ? undefined : innerNamed(outer, text);
  }
  if (isModuleBlock(parent) && exposed(namespace)) return undefined;
  const statements = statementsOf(parent);
  if (statements === undefined) return alone(namespace);
  return remembered(MERGING, parent, text, () => namespacesNamed(statements, text));
}

/**
 * A merge a body reads with its own first, of an exported namespace of the body or of a dotted name
 * within one: the body's own declarations (`own`), then those of the merge every body of its
 * namespace shares (`shared`), of which it reads those it is shown (`reads`). Each of `shared` is
 * `depth` parts within a namespace one of the bodies exports, which is the one tested.
 */
interface BodyMerge {
  readonly block: ModuleBlock;
  readonly depth: number;
  readonly own: readonly ModuleDeclaration[];
  readonly shared: readonly ModuleDeclaration[];
}

/**
 * The merge `namespace`, an exported namespace of a body or a dotted name within one, is read of
 * (`BodyMerge`), each list read once: the body's own (`MERGING`), and the merge's one of each name
 * (`groupNamed`), and of a dotted name, those of its inner part (`innerNamed`); none of another.
 */
function bodyMergeOf(namespace: ModuleDeclaration): BodyMerge | undefined {
  const { name, parent } = namespace;
  const text = isIdentifier(name) ? name.text : '';
  if (isModuleDeclaration(parent)) {
    const outer = bodyMergeOf(parent);
    if (outer === undefined) return undefined;
    const own = innerNamed(outer.own, text);
    const shared = innerNamed(outer.shared, text);
    return { block: outer.block, depth: outer.depth + 1, own, shared };
  }
  if (!isModuleBlock(parent) || !isModuleDeclaration(parent.parent)) return undefined;
  const own = remembered(MERGING, parent, text, () =>
    namespacesNamed(ownDeclaring(parent).get(text) ?? [], text),
  );
  const shared = groupNamed(exportsDeclaring(parent.parent), text);
  return { block: parent, depth: 0, own, shared };
}

/**
 * What the bodies `namespace` merges of expose as `name`, in their order (`exposedContents`): of a
 * merge every body shares, by one index of it (`MERGED`); of a body's (`BodyMerge`), its own first,
 * then what the merge's one index holds of the name that the body is shown — of the candidates of
 * the name alone, as a list of each body's would hold all the merge's. The body's own are read by one
 * index of its stable list too (`exposedDeclaring`), so a miss is one look of a map.
 */
export function membersNamed(namespace: ModuleDeclaration, name: string): readonly Statement[] {
  const shared = sharedMerge(namespace);
  if (shared !== undefined) return exposedDeclaring(shared).get(name) ?? [];
  const merge = bodyMergeOf(namespace);
  if (merge === undefined) return [];
  const others = (exposedDeclaring(merge.shared).get(name) ?? []).filter((statement) =>
    reads(merge, holderOf(statement)),
  );
  return [...(exposedDeclaring(merge.own).get(name) ?? []), ...others];
}

/**
 * Whether the body of `merge` reads `namespace`, of the merge's shared list (`BodyMerge`): the
 * namespace one of the bodies exports that it is within, `depth` parts up, is another body's than
 * its own — which it reads first — and is shown to it (`shown`).
 */
function reads(merge: BodyMerge, namespace: ModuleDeclaration): boolean {
  let exported = namespace;
  for (let up = 0; up < merge.depth; up += 1) exported = holderOf(exported);
  return exported.parent !== merge.block && shown(exported, aroundOf(merge.block));
}

/**
 * The namespaces named `name` among what the bodies of `outer`, a list kept, expose — the inner part
 * of a dotted name, and those that merge with it — read once of the list (`INNER`).
 */
function innerNamed(
  outer: readonly ModuleDeclaration[],
  name: string,
): readonly ModuleDeclaration[] {
  return remembered(INNER, outer, name, () => {
    return namespacesNamed(
      outer.flatMap((each) => exposedContents(each)),
      name,
    );
  });
}

/** The namespaces named `name` among what the bodies of a merge export (`exported`), read once. */
function groupNamed(exported: Declaring, name: string): readonly ModuleDeclaration[] {
  return remembered(GROUPS, exported, name, () => namespacesNamed(exported.get(name) ?? [], name));
}

/**
 * The namespace whose body exposes `statement` (`exposedContents`): of a statement of a block, the
 * namespace the block is the body of; of the dotted inner part of a name, the outer.
 */
function holderOf(statement: Statement): ModuleDeclaration {
  const { parent } = statement;
  return (isModuleBlock(parent) ? parent.parent : parent) as ModuleDeclaration;
}

/** The list of `namespace` alone, the same at each read (`ALONE`). */
function alone(namespace: ModuleDeclaration): readonly ModuleDeclaration[] {
  let list = ALONE.get(namespace);
  if (list === undefined) {
    list = [namespace];
    ALONE.set(namespace, list);
    KEPT.add(list);
  }
  return list;
}

/**
 * Keeps `list`, read again of the same declarations (`namespacesOf`), among the lists whose index of
 * what they expose may be kept (`KEPT`).
 */
export function keep(list: readonly ModuleDeclaration[]): void {
  KEPT.add(list);
}

/** The namespaces of `statements` named `name`, in their order. */
function namespacesNamed(
  statements: readonly Statement[],
  name: string,
): readonly ModuleDeclaration[] {
  return statements.flatMap((statement) => {
    const found =
      isModuleDeclaration(statement) &&
      isIdentifier(statement.name) &&
      statement.name.text === name;
    return found ? [statement] : [];
  });
}

/** The namespaces `read` answers of `key` and `name`, read once into `cache` and kept (`KEPT`). */
function remembered<Key extends Declaring | Node | readonly ModuleDeclaration[]>(
  cache: WeakMap<Key, Map<string, readonly ModuleDeclaration[]>>,
  key: Key,
  name: string,
  read: () => readonly ModuleDeclaration[],
): readonly ModuleDeclaration[] {
  let byName = cache.get(key);
  if (byName === undefined) {
    byName = new Map();
    cache.set(key, byName);
  }
  let value = byName.get(name);
  if (value === undefined) {
    value = read();
    byName.set(name, value);
    KEPT.add(value);
  }
  return value;
}

/**
 * What a namespace declaration lets the others that merge with it see: the dotted inner namespace
 * that is its body, or the statements of its body that are exported, or all of them where it is
 * ambient but for the imports.
 */
export function exposedContents(namespace: ModuleDeclaration): readonly Statement[] {
  const { body } = namespace;
  if (body === undefined) return [];
  if (isModuleDeclaration(body)) return [body];
  return isModuleBlock(body) ? body.statements.filter((statement) => exposed(statement)) : [];
}

/**
 * What is in scope in a namespace's body as `name`, in their order: its own statements, then those
 * the other bodies of its namespace expose, which are members of it (`namespaceStatements` of
 * `local-type-namespaces.ts`, but for what the context of a body does not export, nor for what is
 * within a namespace that an enclosing body keeps private). Of the name alone: the body's own are
 * read once of it (`OWN`), and what the bodies export once of the merge (`EXPORTS`), as each body
 * of thousands would otherwise hold all of what the others export.
 */
export function bodyNamed(block: ModuleBlock, name: string): readonly Statement[] {
  const own = ownDeclaring(block).get(name) ?? [];
  const { parent } = block;
  const exported = isModuleDeclaration(parent) ? (exportsDeclaring(parent).get(name) ?? []) : [];
  const around = aroundOf(block);
  // What the body itself exports is its own, where it stands among them.
  const others = exported.filter((statement) => statement.parent !== block);
  return [...own, ...others].filter((statement) => shown(statement, around));
}

/** What `block`'s own statements declare, read once (`OWN`). */
export function ownDeclaring(block: ModuleBlock): Declaring {
  let own = OWN.get(block);
  if (own === undefined) {
    own = declaringOf(block.statements);
    OWN.set(block, own);
  }
  return own;
}

/** What the bodies `namespace` merges of export declares (`mergedExports`), read once of the merge. */
function exportsDeclaring(namespace: ModuleDeclaration): Declaring {
  const exported = mergedExports(namespace);
  let declaring = EXPORTS.get(exported);
  if (declaring === undefined) {
    declaring = declaringOf([...new Set(exported)]);
    EXPORTS.set(exported, declaring);
  }
  return declaring;
}

/** The nodes about `block`, itself among them, up to the file, read once (`AROUND`). */
function aroundOf(block: ModuleBlock): ReadonlySet<Node> {
  let around = AROUND.get(block);
  if (around === undefined) {
    const nodes = new Set<Node>();
    for (let at: Node = block; !isSourceFile(at); at = at.parent) nodes.add(at);
    around = nodes;
    AROUND.set(block, around);
  }
  return around;
}

/**
 * Whether a statement of another body is a member of a namespace that `around`, the nodes about
 * the one that looks, are within: the statement is exposed in its body, and so is each namespace
 * of it, in its own enclosing body, up to the body that holds the looker too. Declarations that
 * share a body merge by their names, whether exported or not (`namespace A` twice in one body);
 * a namespace that an enclosing body does not export is private to that body (`namespace N` of an
 * ambient body with an `export {}`), with whatever it holds, to the other bodies of its outer
 * namespace.
 */
function shown(statement: Statement, around: ReadonlySet<Node>): boolean {
  let at: Statement = statement;
  while (!around.has(at.parent)) {
    const { parent } = at;
    // The dotted inner namespace of a name is exported by the parser, so only a block's can lack it.
    if (isModuleBlock(parent) && !exposed(at)) return false;
    const holder = isModuleBlock(parent) ? parent.parent : parent;
    if (!isModuleDeclaration(holder)) return true;
    at = holder;
  }
  return true;
}

/**
 * Whether a statement of a namespace's body is a member of the namespace: it is exported, or the
 * namespace is ambient with no export declaration, where every statement is but an `import … =`
 * alias (`ExportContext`, which TypeScript sets of the namespace, not of each statement: a `declare`
 * statement in a body that is not ambient is private).
 */
export function exposed(statement: Statement): boolean {
  const { modifiers } = statement as { readonly modifiers?: readonly Node[] };
  if (modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true) {
    return true;
  }
  const holder = isModuleBlock(statement.parent) ? statement.parent.parent : undefined;
  return (
    holder !== undefined &&
    isModuleDeclaration(holder) &&
    // eslint-disable-next-line no-bitwise -- TypeScript says an export context in these flags alone.
    (holder.flags & NodeFlags.ExportContext) !== 0 &&
    !isImportEqualsDeclaration(statement)
  );
}

/** Ordinary and namespace blocks keep their statements; a switch's clauses share one scope. */
export function statementsOf(node: Node): readonly Statement[] | undefined {
  if (isCaseBlock(node)) return node.clauses.flatMap((clause) => clause.statements);
  return isBlock(node) || isModuleBlock(node) || isSourceFile(node) ? node.statements : undefined;
}

/**
 * What the bodies of `namespaces` expose as `name`, in their order: of a list kept (`KEPT`), by one
 * index of it, read once; of a list made anew, by each namespace's own, which a list made anew of
 * them at each read would otherwise read again whole.
 */
export function exposedNamed(
  namespaces: readonly ModuleDeclaration[],
  name: string,
): readonly Statement[] {
  if (KEPT.has(namespaces)) return exposedDeclaring(namespaces).get(name) ?? [];
  return namespaces.flatMap((namespace) => exposingOf(namespace).get(name) ?? []);
}

/** What the body of `namespace` exposes declares (`exposedContents`), read once (`EXPOSING`). */
function exposingOf(namespace: ModuleDeclaration): Declaring {
  let exposing = EXPOSING.get(namespace);
  if (exposing === undefined) {
    exposing = declaringOf(exposedContents(namespace));
    EXPOSING.set(namespace, exposing);
  }
  return exposing;
}

/** What the bodies of `namespaces` expose declares (`exposedContents`), read once of the list (`MERGED`). */
function exposedDeclaring(namespaces: readonly ModuleDeclaration[]): Declaring {
  let exposing = MERGED.get(namespaces);
  if (exposing === undefined) {
    exposing = declaringOf(namespaces.flatMap((each) => exposedContents(each)));
    MERGED.set(namespaces, exposing);
  }
  return exposing;
}

/** What `statements` declare, by name, in their order (`declaredNames`). */
export function declaringOf(statements: readonly Statement[]): Declaring {
  const found = new Map<string, Statement[]>();
  for (const statement of statements) {
    for (const name of declaredNames(statement)) {
      const named = found.get(name);
      if (named === undefined) found.set(name, [statement]);
      else named.push(statement);
    }
  }
  return found;
}

/** The names a statement declares, whatever it is. */
function declaredNames(statement: Statement): readonly string[] {
  if (isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      bindingIdentifiers(declaration.name).map((bound) => bound.text),
    );
  }
  if (isImportDeclaration(statement)) {
    const clause = statement.importClause;
    const named = clause?.namedBindings;
    const names = clause?.name === undefined ? [] : [clause.name.text];
    if (named === undefined) return names;
    return isNamespaceImport(named)
      ? [...names, named.name.text]
      : [...names, ...named.elements.map((each) => each.name.text)];
  }
  if (isModuleDeclaration(statement)) {
    return isIdentifier(statement.name) ? [statement.name.text] : [];
  }
  const named =
    isFunctionDeclaration(statement) ||
    isClassDeclaration(statement) ||
    isEnumDeclaration(statement) ||
    isInterfaceDeclaration(statement) ||
    isTypeAliasDeclaration(statement) ||
    isImportEqualsDeclaration(statement);
  return named && statement.name !== undefined ? [statement.name.text] : [];
}

/**
 * Whether a statement of a namespace's body, or of a file's, is erased with no export: `declare`,
 * which a body that is not ambient itself may carry on a statement of its own, binds no value that
 * the code of the body could read, so that a bare reference passes it to the name around it.
 */
export function erased(statement: Statement): boolean {
  const { modifiers } = statement as { readonly modifiers?: readonly Node[] };
  return (
    isModuleBlock(statement.parent) &&
    modifiers?.some((modifier) => modifier.kind === SyntaxKind.DeclareKeyword) === true &&
    modifiers.every((modifier) => modifier.kind !== SyntaxKind.ExportKeyword)
  );
}
