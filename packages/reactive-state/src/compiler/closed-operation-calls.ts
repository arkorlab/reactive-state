import {
  type Expression,
  isCallExpression,
  isExportAssignment,
  isExportDeclaration,
  isExportSpecifier,
  isExternalModuleReference,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { browserOnlyIn } from './browser-only.ts';
import { exportsOf } from './closed-exports.ts';
import { outsideRendered } from './closed-rendered.ts';
import { callsRequire, literalSpecifier } from './load-specifiers.ts';
import { handedAlone, handedOn, isWrapper, uncast } from './operation-handing.ts';
import { declaringOf, type Imported, importsIn } from './read-declarations.ts';
import type { Within } from './readings.ts';
import { isTypeOnly, readsBinding } from './scope.ts';

/**
 * Which reads of the `'use server'` modules a module imports are calls, read off its syntax in one
 * walk (`calledIn`), for the operations it may call as it runs (`closed-operations.ts`). A read is
 * **handed on** where it stands in a JSX attribute's expression, as it is or bound, or is the action
 * React's `useActionState` is handed (`handedOn`); in the code of the browser alone
 * (`browserOnlyIn`); in a function of the module's own that opens with `'use server'` and is only
 * handed on (`handedAlone`); or in an export, a call only where the module is an operations module
 * itself. Every other read is a call. A module loaded by a literal, `import('x')` or `require('x')`,
 * is held whole. Of a component's browser part, nothing is read of what runs elsewhere than as it
 * renders (`closed-rendered.ts`): a function it holds, but one called where it is written or given to
 * a call that runs it then.
 */

/** An operation: its module's file, and the export it is of it — `*` for the module whole. */
export interface Operation {
  readonly file: string;
  readonly name: string;
}

/** What reading a module's calls asks of the module it is, of those it imports, and of its code. */
interface Importing {
  /** Whether an export of an operation is a call: of a `'use server'` module's own exports. */
  readonly exports: boolean;
  /** The operations the export `name` of the module `specifier` names; every one of it for `*`. */
  readonly operationsOf: (specifier: string, name: string) => readonly Operation[];
  /**
   * The operations the member `member` is of what the export `name` of the module `specifier`
   * names, where that is a module whole; none (`undefined`) where it is no module whole.
   */
  readonly memberOf: (
    specifier: string,
    name: string,
    member: string,
  ) => readonly Operation[] | undefined;
}

/** How a module whole is named, as an import's and an export's name is. */
const WHOLE = '*';

/**
 * Whether `node` reads no value as the code runs: a type's, an import's own names. TypeScript's alias
 * of another name's member, `import run = actions.save`, reads one.
 */
function readsNothing(node: Node): boolean {
  return (
    isTypeOnly(node) ||
    (isExportDeclaration(node) && node.isTypeOnly) ||
    isImportDeclaration(node) ||
    (isImportEqualsDeclaration(node) && isExternalModuleReference(node.moduleReference))
  );
}

/** The text a call names a module by, where it is written as it is: `'x'` of `import('x')`. */
function loadedBy(node: Node): string | undefined {
  if (!isCallExpression(node) || node.expression.kind !== SyntaxKind.ImportKeyword) {
    return undefined;
  }
  const [specifier] = node.arguments;
  return specifier !== undefined &&
    (isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier))
    ? specifier.text
    : undefined;
}

/**
 * Whether `node` is a name of an export that reads nothing of what the file imports by the name:
 * of `export { track } from 'x'`, that module's; of `export { type track }`, a type's; and of
 * `export { plain as track }`, `track`, the name the export gives — `plain` is the read.
 */
function exportsNoRead(node: Node): boolean {
  const { parent } = node;
  if (!isExportSpecifier(parent)) {
    return false;
  }
  if (parent.isTypeOnly || (parent.propertyName !== undefined && parent.name === node)) {
    return true;
  }
  const statement = parent.parent.parent;
  return isExportDeclaration(statement) && statement.moduleSpecifier !== undefined;
}

/**
 * The import a default export's value names, past what wraps it (`uncast`): the import a name is,
 * `export default track`, or a member of a module imported whole, `export default actions.track`.
 * None of any other value.
 */
export function namedBy(
  value: Expression,
  imports: ReadonlyMap<string, Imported>,
): Imported | undefined {
  const named = uncast(value);
  if (isIdentifier(named)) {
    return imports.get(named.text);
  }
  if (!isPropertyAccessExpression(named) || !isIdentifier(named.expression)) {
    return undefined;
  }
  const whole = imports.get(named.expression.text);
  return whole?.name === WHOLE ? { name: named.name.text, specifier: whole.specifier } : undefined;
}

/**
 * Whether `read` is what an export exports: a specifier's, or a default's whose value names an
 * import (`namedBy`) — none of `export =`.
 */
function isExported(read: Node): boolean {
  if (isExportSpecifier(read.parent)) {
    return true;
  }
  let at = read;
  while (isWrapper(at.parent)) {
    at = at.parent;
  }
  const statement = at.parent;
  return (
    isExportAssignment(statement) &&
    !statement.isExportEquals &&
    namedBy(statement.expression, importsIn(statement.getSourceFile())) !== undefined
  );
}

/**
 * The operations the member `accessed` reads is, of what `imported` names, where that is a module
 * whole; none (`undefined`) of any other import.
 */
function membersAt(
  accessed: PropertyAccessExpression,
  imported: Imported,
  importing: Importing,
): readonly Operation[] | undefined {
  const member = accessed.name.text;
  return imported.name === WHOLE
    ? importing.operationsOf(imported.specifier, member)
    : importing.memberOf(imported.specifier, imported.name, member);
}

/**
 * The operations a read at `node` may call: of a name `locals` import, where no scope around the
 * read declares it again (`declaringOf`), a member of a module whole being the operation of that
 * name. None where the read hands it on.
 */
function calledAt(
  node: Node,
  locals: ReadonlyMap<string, Imported>,
  importing: Importing,
): readonly Operation[] {
  if (locals.size === 0 || !isIdentifier(node) || !locals.has(node.text) || !readsBinding(node)) {
    return [];
  }
  const imported = exportsNoRead(node) ? undefined : declaringOf(node)?.imported;
  if (imported === undefined) {
    return [];
  }
  const { parent } = node;
  const accessed =
    isPropertyAccessExpression(parent) && parent.expression === node ? parent : undefined;
  const members = accessed === undefined ? undefined : membersAt(accessed, imported, importing);
  const read = members === undefined ? node : parent;
  const calls = isExported(read) ? importing.exports : !handedOn(read);
  if (!calls) {
    return [];
  }
  return members ?? importing.operationsOf(imported.specifier, imported.name);
}

/**
 * The operations `statement` exports of another module, `export … from 'x'`: each it names, by the
 * name it has there, and all of a module it exports whole — none of a type's.
 */
function exportedFrom(statement: Statement, importing: Importing): readonly Operation[] {
  if (!isExportDeclaration(statement) || statement.isTypeOnly) {
    return [];
  }
  const from = statement.moduleSpecifier;
  if (statement.exportClause === undefined) {
    return from !== undefined && isStringLiteral(from)
      ? importing.operationsOf(from.text, WHOLE)
      : [];
  }
  return exportsOf(statement).flatMap(({ imported }) =>
    imported === undefined ? [] : importing.operationsOf(imported.specifier, imported.name),
  );
}

/**
 * The specifiers `sourceFile` loads modules by through CommonJS's `require` (`callsRequire`), written
 * as literals, outside the code of the browser alone — of `within`, those nodes alone — and outside what
 * `apart` says runs elsewhere.
 */
function requiredOf(
  sourceFile: SourceFile,
  within: readonly Node[] | undefined,
  apart: (node: Node) => boolean,
): readonly string[] {
  const found: string[] = [];
  const skips = browserOnlyIn(sourceFile);
  const visit = (node: Node): void => {
    if (skips(node) || apart(node)) {
      return;
    }
    const specifier = callsRequire(node) ? literalSpecifier(node.arguments[0]) : undefined;
    if (specifier !== undefined) {
      found.push(specifier);
    }
    node.forEachChild(visit);
  };
  if (within === undefined) {
    sourceFile.forEachChild(visit);
  } else {
    for (const node of within) {
      visit(node);
    }
  }
  return found;
}

/** No code held back: what is read whole. */
const WHOLLY = (): boolean => false;

/**
 * The operations modules `sourceFile` may call, by file, each with the first export it may call of
 * it — `*` where it holds the module whole — in one walk of its code; of `within`, where given,
 * what that code of it may call alone: its nodes whole, and its rendered nodes outside what runs
 * elsewhere (`outsideRendered`).
 */
export function calledIn(
  sourceFile: SourceFile,
  importing: Importing,
  within?: Within,
): ReadonlyMap<string, string> {
  const called = new Map<string, string>();
  const add = (operations: readonly Operation[]): void => {
    for (const each of operations) {
      if (!called.has(each.file)) {
        called.set(each.file, each.name);
      }
    }
  };
  const locals = new Map(
    [...importsIn(sourceFile)].filter(
      ([, imported]) => importing.operationsOf(imported.specifier, imported.name).length > 0,
    ),
  );
  const skips = browserOnlyIn(sourceFile);
  const reading = (held: (node: Node) => boolean): ((node: Node) => void) => {
    const visit = (node: Node): void => {
      if (readsNothing(node) || skips(node) || held(node) || handedAlone(node)) {
        return;
      }
      const loaded = loadedBy(node);
      add(
        loaded === undefined
          ? calledAt(node, locals, importing)
          : importing.operationsOf(loaded, WHOLE),
      );
      node.forEachChild(visit);
    };
    return visit;
  };
  const rendered = within?.rendered ?? [];
  const skipsOutside = outsideRendered(rendered);
  const whole = reading(WHOLLY);
  if (within === undefined) {
    sourceFile.forEachChild(whole);
  } else {
    const outside = reading(skipsOutside);
    for (const node of within.nodes) {
      whole(node);
    }
    for (const node of rendered) {
      outside(node);
    }
  }
  const required = (nodes: readonly Node[] | undefined, held: (node: Node) => boolean) =>
    requiredOf(sourceFile, nodes, (node) => held(node) || handedAlone(node));
  const loaded =
    within === undefined
      ? required(undefined, WHOLLY)
      : [...required(within.nodes, WHOLLY), ...required(rendered, skipsOutside)];
  for (const specifier of loaded) {
    add(importing.operationsOf(specifier, WHOLE));
  }
  if (importing.exports) {
    for (const statement of sourceFile.statements) {
      add(exportedFrom(statement, importing));
    }
  }
  return called;
}
