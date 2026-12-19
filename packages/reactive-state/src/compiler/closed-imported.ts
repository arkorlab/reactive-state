import {
  type Expression,
  type Identifier,
  isClassDeclaration,
  isExportAssignment,
  isFunctionDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { topDeclarationOf, topLevelOf } from './closed-kept-names.ts';
import {
  exportsOf,
  type Holder,
  type HolderReading,
  holdersOf,
  importOf,
} from './closed-writes-holders.ts';
import { isScript } from './typescript.ts';
import { insideOf } from './uses.ts';

/**
 * What a name a module imports names, as the closed rule of what a module keeps between calls asks
 * it (`closed-whole.ts`, `closed-part-calls.ts`): the export a callee calls, by the specifier of its
 * package, or of its module, and its name there (`exportCalled`); and what declares it, in the
 * modules of the application's that hold it (`declarationsOf`).
 */

/** An export, by what the module that calls it imports it of, and its name there. */
interface Export {
  readonly from: string;
  readonly name: string;
}

/** The export `callee` names: `memo`, or `React.memo` of the whole of its module or its default. */
export function exportCalled(callee: Expression): Export | undefined {
  const value = insideOf(callee);
  const member = isPropertyAccessExpression(value) ? value.name.text : undefined;
  const name = isPropertyAccessExpression(value) ? insideOf(value.expression) : value;
  const imported =
    isIdentifier(name) && topDeclarationOf(name) !== undefined ? importOf(name) : undefined;
  if (imported === undefined) {
    return undefined;
  }
  if (member === undefined) {
    return { from: imported.specifier, name: imported.name };
  }
  return imported.name === '*' || imported.name === 'default'
    ? { from: imported.specifier, name: member }
    : undefined;
}

/**
 * Whether `callee` is `json` of Next.js's `NextResponse`, which reads what it is given as the
 * platform's `Response.json` does.
 */
export function answersJson(callee: Expression): boolean {
  const value = insideOf(callee);
  if (!isPropertyAccessExpression(value) || value.name.text !== 'json') {
    return false;
  }
  const name = insideOf(value.expression);
  const imported =
    isIdentifier(name) && topDeclarationOf(name) !== undefined ? importOf(name) : undefined;
  return imported?.specifier === 'next/server' && imported.name === 'NextResponse';
}

/** The statement `sourceFile` exports its default by: a function's, a class's, or a value's. */
function defaultOf(sourceFile: SourceFile): Statement | undefined {
  return sourceFile.statements.find((statement) => {
    const declares = isFunctionDeclaration(statement) || isClassDeclaration(statement);
    return (
      isExportAssignment(statement) ||
      (declares && statement.modifiers?.some(({ kind }) => kind === SyntaxKind.DefaultKeyword))
    );
  });
}

/**
 * What declares the value of `held`, of a script: by its name, or by the statement that exports it
 * by default; of the script's whole, `*`, each value of its own it exports.
 */
function declaredBy(held: Holder, reading: HolderReading): readonly Node[] {
  const sourceFile = reading.parse(held.holder);
  const exported = [...exportsOf(sourceFile).names.values()].filter((each) => 'own' in each);
  return (held.name === '*' ? exported : [held]).flatMap(({ local = 'default' }) => {
    const declared = topLevelOf(sourceFile).get(local);
    return declared ?? (local === 'default' ? defaultOf(sourceFile) : undefined) ?? [];
  });
}

/** Whether any name `file` exports may be a package's: it exports all of one, `export * from 'lucide-react'`. */
function exportsPackage(file: string, reading: HolderReading): boolean {
  const { stars } = exportsOf(reading.parse(file));
  return stars.some((specifier) => reading.targetOf(specifier, file) === undefined);
}

/**
 * What declares the value of `name`, of a module's top level: there, or in the scripts of the
 * application's that hold it, where it is a module's whole each value that module exports, but the
 * one of `member`, where the code reads one of it. None is found of a package's, nor of a document;
 * and nothing is said of one the application's own scripts hold and declare in no way the code shows,
 * as CommonJS exports it.
 */
export function declarationsOf(
  name: Identifier,
  reading: HolderReading,
  member?: string,
): readonly Node[] | undefined {
  const declared = topDeclarationOf(name);
  const imported = declared === undefined ? undefined : importOf(declared);
  if (declared === undefined || imported === undefined) {
    return declared === undefined ? [] : [declared];
  }
  const holders = holdersOf({ ...imported, member }, name.getSourceFile().fileName, reading);
  const scripts = holders.filter(({ holder }) => isScript(holder));
  const found = scripts.flatMap((held) => declaredBy(held, reading));
  const isUnshown =
    found.length === 0 &&
    scripts.length > 0 &&
    scripts.every(({ holder }) => !exportsPackage(holder, reading));
  return isUnshown ? undefined : found;
}
