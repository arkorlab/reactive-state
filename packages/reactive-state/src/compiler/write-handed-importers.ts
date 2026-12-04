import {
  type Expression,
  type Identifier,
  isAsExpression,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExportAssignment,
  isExportDeclaration,
  isExportSpecifier,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isNewExpression,
  isNonNullExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isSatisfiesExpression,
  isSourceFile,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { importedNativePath } from './cross-native-callables.ts';
import { followed } from './cross-write-origins.ts';
import type { WriteReading } from './cross-write-types.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { readsBinding } from './scope.ts';
import { declaringOf, type Imported, importsIn, type Keys } from './write-declarations.ts';
import { sameNode } from './write-handed-formals.ts';
import { nativeWritten } from './write-handed-native-writes.ts';
import { importedMembersGiven, type MemberGiven } from './write-members.ts';
import { heldByValue } from './write-origins.ts';

/**
 * What the modules of the application do, through their imports, with what a module declares
 * (`write-handed-alternatives.ts`, `write-handed-formals.ts`): the members they assign it, and
 * whether one hands it on whole, where code out of sight may replace a member of it.
 */

/** A reading, and every module of the application's it reads — whose imports may change what another declares — where it reads them all. */
export interface Sight {
  readonly reading: WriteReading;
  readonly files?: readonly string[] | undefined;
}

/** What modules do through their imports with what a module declares by a name. */
export interface Outside {
  /** The members they assign it, by the path off what the module declares. */
  readonly given: readonly MemberGiven[];
  /** Whether one may hand it on: code the compile does not read may then replace a member of it. */
  readonly open: boolean;
  /** The only whole-value handoff, when there is exactly one and its source is known. */
  readonly soleOpen?: Identifier | undefined;
}

/** A name a module declares at its top, and the members a value is read by off it. */
interface Holding {
  readonly holder: string;
  readonly name: string;
  readonly path: Keys;
}

/** Nothing done out of the module. */
const NONE: Outside = { given: [], open: false };

/** What the imports of the modules of each list do with each name a module declares, by `file#name`, read once. */
const INDEXES = new WeakMap<readonly string[], Map<string, Outside>>();

/**
 * What the modules `reading` reads do through their imports with what `name` names — a name a
 * module declares at its top and exports, or an import of one; nothing of another. Nothing where
 * the sight names no modules (`files`): a module's own code is read alone, as of what it keeps.
 */
export function outsideOf(name: Identifier, sight: Sight, except?: Identifier): Outside {
  const { reading, files } = sight;
  if (files === undefined) return NONE;
  const holdings = holdingsOf(name, reading);
  if (holdings.length === 0) return NONE;
  const index = indexOf(files, reading);
  const given: MemberGiven[] = [];
  let open = false;
  for (const { holder, name: held, path } of holdings) {
    open ||= index.get(`${holder}#*`)?.open === true;
    const outside = index.get(`${holder}#${held}`) ?? NONE;
    open ||= outside.open && (except === undefined || outside.soleOpen !== except);
    for (const each of outside.given) {
      if (prefixed(each.path, path)) given.push({ ...each, path: each.path.slice(path.length) });
    }
  }
  return { given, open };
}

/** Whether `path` reads on past `prefix`, a key the compile cannot read standing for any. */
function prefixed(path: Keys, prefix: Keys): boolean {
  if (path.length < prefix.length) return false;
  return prefix.every((key, at) => key === undefined || path[at] === undefined || path[at] === key);
}

/**
 * Which names of which modules `name` is: of an import, the names it follows to
 * (`followed`); of a name its module declares at its top and exports, that name.
 */
function holdingsOf(name: Identifier, reading: WriteReading): readonly Holding[] {
  const file = name.getSourceFile().fileName;
  if (declaringOf(name)?.imported !== undefined) return holdingsOfImport(name, file, reading);
  const declaration = frameDeclarationOf(name);
  if (declaration === undefined || !topLevel(declaration)) return [];
  return exportedNames(declaration, name).map((exportedAs) => {
    return {
      holder: file,
      name: exportedAs,
      path: [],
    };
  });
}

/** The names of modules of the application's that `value`, an import or a member of one, is. */
function holdingsOfImport(value: Node, file: string, reading: WriteReading): readonly Holding[] {
  if (
    !isIdentifier(value) &&
    !isPropertyAccessExpression(value) &&
    !isElementAccessExpression(value)
  )
    return [];
  const imports = heldByValue(value, []);
  return imports.flatMap((each) => followed(each, file, { reading, seen: new Set() }));
}

/** Whether `declaration` is one of its module's own, at its top. */
function topLevel(declaration: Node): boolean {
  if (isFunctionDeclaration(declaration) || isClassDeclaration(declaration))
    return isSourceFile(declaration.parent);
  if (!isVariableDeclaration(declaration)) return false;
  const statement = declaration.parent.parent;
  return isVariableStatement(statement) && isSourceFile(statement.parent);
}

/**
 * The names a module exports what `declaration` binds by `name` under, which importers read it by:
 * its own where marked so (`default` of `export default function`), the name an export list gives
 * it (`export { box as viewerBox }`), `default` of `export default box`.
 */
function exportedNames(declaration: Node, name: Identifier): readonly string[] {
  const marked = isVariableDeclaration(declaration) ? declaration.parent.parent : declaration;
  const modifiers = (marked as { readonly modifiers?: readonly Node[] }).modifiers ?? [];
  const names = new Set<string>();
  const kinds = new Set(modifiers.map((each) => each.kind));
  if (kinds.has(SyntaxKind.ExportKeyword))
    names.add(kinds.has(SyntaxKind.DefaultKeyword) ? 'default' : name.text);
  const visit = (node: Node): void => {
    if (isExportSpecifier(node) && (node.propertyName ?? node.name).getText() === name.text)
      names.add(node.name.text);
    else if (isExportAssignment(node)) {
      if (isIdentifier(node.expression) && node.expression.text === name.text) names.add('default');
    } else node.forEachChild(visit);
  };
  declaration.getSourceFile().forEachChild(visit);
  return [...names];
}

/** What the imports of `files` do with each name a module declares, read once per list. */
function indexOf(files: readonly string[], reading: WriteReading): ReadonlyMap<string, Outside> {
  let index = INDEXES.get(files);
  if (index === undefined) {
    index = new Map();
    for (const file of files) indexed(file, reading, index);
    INDEXES.set(files, index);
  }
  return index;
}

/** Notes in `index` what `file`'s imports do with the names they import. */
function indexed(file: string, reading: WriteReading, index: Map<string, Outside>): void {
  const source = reading.parse(file);
  const imports = importsIn(source);
  if (imports.size === 0) return;
  for (const [local, uses] of importReads(source, imports)) {
    const imported = imports.get(local);
    if (imported === undefined || uses.length === 0) continue;
    if (imported.name === '*') namespaceIndexed(uses, imported, { file, reading, index });
    else importIndexed(uses, { file, reading, index });
  }
}

/** Where `indexed` notes what one module does, and the modules it reads. */
interface Indexing {
  readonly file: string;
  readonly reading: WriteReading;
  readonly index: Map<string, Outside>;
}

/** The reads of each name `imports` brings, in `source`'s code. */
function importReads(
  source: SourceFile,
  imports: ReadonlyMap<string, Imported>,
): ReadonlyMap<string, readonly Identifier[]> {
  const reads = new Map<string, Identifier[]>();
  const visit = (node: Node): void => {
    // An import's own names, and an export list's, read nothing.
    if (isImportDeclaration(node) || isExportDeclaration(node)) return;
    if (isExportAssignment(node) && isIdentifier(node.expression)) return;
    if (isIdentifier(node) && imports.has(node.text) && readsBinding(node)) {
      const imported = declaringOf(node)?.imported;
      if (imported !== undefined && imported === imports.get(node.text)) {
        const same = reads.get(node.text);
        if (same === undefined) reads.set(node.text, [node]);
        else same.push(node);
      }
    }
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  return reads;
}

/** Notes what a module does with a name or a default it imports, read at `uses`. */
function importIndexed(uses: readonly Identifier[], indexing: Indexing): void {
  const [first] = uses;
  if (first === undefined) return;
  const holdings = holdingsOfImport(first, indexing.file, indexing.reading);
  const given = importedMembersGiven(first);
  // Read but to read, write or call a member off it, or to call it, it is handed on.
  const handed = uses.filter((use) => handedOn(use, indexing.reading));
  const open = handed.length === 1 ? (handed[0] ?? false) : handed.length > 0;
  for (const holding of holdings) noted(holding, given, open, indexing.index);
}

/** Notes what a module does with the members of a namespace it imports, read at `uses`. */
function namespaceIndexed(
  uses: readonly Identifier[],
  imported: Imported,
  indexing: Indexing,
): void {
  const { file, reading, index } = indexing;
  const target = reading.targetOf(imported.specifier, file);
  const [first] = uses;
  if (target === undefined || first === undefined) return;
  const given = importedMembersGiven(first);
  const members = new Map<string, { readonly at: Node; open: boolean }>();
  for (const use of uses) {
    const member = memberOff(use);
    const key = member === undefined ? undefined : frameMemberName(member);
    // The namespace handed on whole, or read by a key the compile cannot read: any export.
    if (member === undefined || key === undefined) {
      noted({ holder: target, name: '*', path: [] }, [], true, index);
      continue;
    }
    const known = members.get(key) ?? { at: member, open: false };
    known.open ||= memberOff(member) === undefined && !called(member);
    members.set(key, known);
  }
  for (const [key, { at, open }] of members) {
    const own = given
      .filter(({ path }) => path[0] === undefined || path[0] === key)
      .map((each) => ({ ...each, path: each.path.slice(1) }));
    for (const holding of holdingsOfImport(at, file, reading)) noted(holding, own, open, index);
  }
}

/** Notes in `index` what a module does with the name `holding` is: the members it gives it, whether it hands it on. */
function noted(
  holding: Holding,
  given: readonly MemberGiven[],
  open: boolean | Identifier,
  index: Map<string, Outside>,
): void {
  const key = `${holding.holder}#${holding.name}`;
  const known = index.get(key) ?? NONE;
  const moved = given.map((each) => ({ ...each, path: [...holding.path, ...each.path] }));
  const soleOpen = open === false ? known.soleOpen : onlyHandoff(known, open);
  index.set(key, {
    given: [...known.given, ...moved],
    open: known.open || open !== false,
    soleOpen,
  });
}

function onlyHandoff(known: Outside, open: true | Identifier): Identifier | undefined {
  return open !== true && (!known.open || known.soleOpen === open) ? open : undefined;
}

/** The member read off `use`, a read of a name or a member — `sink.run` of `sink` — whatever is done with it; none of another use. */
function memberOff(use: Node): Node | undefined {
  const at = outermost(use);
  const { parent } = at;
  const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
  return member && parent.expression === at ? parent : undefined;
}

/**
 * Whether `use`, a read of an import, hands what it names on — where code may replace a member of
 * it: not to read, write or call a member off it, to call it, to hand it to a call of the
 * language's that writes nothing it is handed there, nor to hand it as `this` to a method of its
 * own through `call`, `apply` or `bind` — `P.resolve.call(P, value)`.
 */
function handedOn(use: Identifier, reading: WriteReading): boolean {
  if (memberOff(use) !== undefined || called(use)) return false;
  const at = outermost(use);
  const call = at.parent;
  if (!isCallExpression(call) && !isNewExpression(call)) return true;
  const callee = unwrapped(call.expression);
  const native =
    nativeCallableSource(callee).path?.join('.') ?? importedNativePath(callee, reading);
  if (native !== undefined) return nativeWritten(call).some((each) => sameNode(each, at));
  return !borrowedByOwn(callee, use);
}

/** Whether `callee` borrows a method of what `use` names — `P.resolve.call` of `P` — as a member call reads it. */
function borrowedByOwn(callee: Expression, use: Identifier): boolean {
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = frameMemberName(callee);
  if (method !== 'call' && method !== 'apply' && method !== 'bind') return false;
  let at = unwrapped(callee.expression);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at))
    at = unwrapped(at.expression);
  return (
    isIdentifier(at) &&
    at.text === use.text &&
    declaringOf(at)?.imported === declaringOf(use)?.imported
  );
}

/** Whether `member` is what a call calls. */
function called(member: Node): boolean {
  const at = outermost(member);
  return (isCallExpression(at.parent) || isNewExpression(at.parent)) && at.parent.expression === at;
}

/** `node` with the parentheses, assertions and non-null marks around it. */
function outermost(node: Node): Node {
  let at = node;
  while (
    isParenthesizedExpression(at.parent) ||
    isAsExpression(at.parent) ||
    isSatisfiesExpression(at.parent) ||
    isNonNullExpression(at.parent)
  )
    at = at.parent;
  return at;
}
