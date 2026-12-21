import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isCallExpression,
  isExportAssignment,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isSpreadElement,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { exportCalled } from './closed-imported.ts';
import { isMember, memberName } from './closed-kept-carried.ts';
import { LOADERS, MAKERS } from './closed-kept-lists.ts';
import { topDeclarationOf, topLevelOf } from './closed-kept-names.ts';
import type { KeptReading } from './closed-kept.ts';
import { memberValues } from './closed-whole.ts';
import { exportsOf, type HolderReading, importOf } from './closed-writes-holders.ts';
import { constantOf } from './declared-names.ts';
import { firstIn } from './first-runs.ts';
import { rootOf } from './kept-code.ts';
import type { KnownKind } from './known-exports.ts';
import { isImport } from './load-specifiers.ts';
import { isSettled } from './module-state.ts';
import { freeReads } from './scope.ts';
import { isScript } from './typescript.ts';
import { insideOf } from './uses.ts';

/**
 * The calls of a library's that answer no state, and those that only read what they are handed, as
 * the closed rules of what a module holds ask them: of the short list the rules are written with,
 * React's and Next.js's (`MAKERS`), and of the list of the exports the compile has read
 * (`known-exports.ts`), each export by the name it is imported by.
 *
 * - **A maker** (`isMaker`), `memo`, `createContext`, a font of `next/font`, `cva`: its answer
 *   holds none of the application's data, so a constant made of one is no state as it stands. What
 *   code writes of it is kept where the code writes, `badge.x = id`, as a function's is.
 * - **A reader** (`isReader`), `clsx`, `twMerge`: it answers text, so what it is handed is handed
 *   to no one.
 *
 * An export of the list is one the code calls by a name: of its import, under any name, through
 * each module of the application's that exports it again by one (`libraryExport`). None of a member
 * of a module's whole, `Variants.cva(…)`, a read the list refuses; none of a name an alias of the
 * application's leads to a module of its own, which is no package's; and none of a package that is
 * not the one read, wherever the call stands (`KeptReading.known`).
 *
 * To a shared child and a shell, whose modules are judged by their declarations alone
 * (`module-state.ts`), a constant of a maker's answer is no state (`isMade`) where what the maker
 * was handed is none either (`isApart`): the declaration of `cache(createCounter())` shows what a
 * call of the application's answers, which may hold anything. An object or a list written there is
 * none where the maker alone holds it, a font's options, a configuration of `cva`; React's makers
 * give it on to whoever reads their answer, `createContext({ … })` its default value under no
 * provider, so to them it is one the module holds, as much as by a name. And `lazy` and
 * `next/dynamic` keep what their function answered first, whoever rendered it first, as long as the
 * isolate lives: it is the module `import()` loads, the same for everyone, where the function calls
 * nothing else and reads no name around it, the database's or a constant's (`loadsAlone`).
 */

/** What the rule is told beside the code: the modules a name is exported again by, and the list. */
type MakersReading = HolderReading & Pick<KeptReading, 'known'>;

/** An export of a package's, and the module that names the package. */
interface LibraryExport {
  readonly specifier: string;
  readonly name: string;
  readonly file: string;
}

/**
 * The export of a package's that `name`, a name its module's top level imports, is: through each
 * module of the application's that exports it again by a name, `export { cva } from
 * 'class-variance-authority'`; none of one a module of the application's holds, nor of one it
 * exports everything of again.
 */
function libraryExport(name: Identifier, reading: HolderReading): LibraryExport | undefined {
  const seen = new Set<string>();
  let file: string = name.getSourceFile().fileName;
  let imported = topDeclarationOf(name) === undefined ? undefined : importOf(name);
  while (imported !== undefined) {
    const target = reading.targetOf(imported.specifier, file);
    if (target === undefined) {
      return { ...imported, file };
    }
    const asked = `${target}\0${imported.name}`;
    if (seen.has(asked) || !isScript(target)) {
      return undefined;
    }
    seen.add(asked);
    const exported = exportsOf(reading.parse(target)).names.get(imported.name);
    imported = exported === undefined || 'own' in exported ? undefined : exported;
    file = target;
  }
  return undefined;
}

/** What `callee`, a name, is by the list of the exports the compile has read; none of another. */
function knownAs(callee: Expression, reading: MakersReading): KnownKind | undefined {
  const name = insideOf(callee);
  const found = isIdentifier(name) ? libraryExport(name, reading) : undefined;
  return found && reading.known?.(found.specifier, found.name, found.file);
}

/** Whether a call of `callee` answers none of the application's data, by a library's contract. */
function isMaker(callee: Expression, reading: MakersReading): boolean {
  const { from = '', name = '' } = exportCalled(callee) ?? {};
  const makers = MAKERS.get(from);
  return makers === 'every' || makers?.has(name) === true || knownAs(callee, reading) === 'maker';
}

/** Whether `callee` only reads what it is handed, by the list, and answers none of it. */
function isReader(callee: Expression, reading: MakersReading): boolean {
  return knownAs(callee, reading) === 'reads';
}

/** What a library's calls answer and read (see above), as what holds a constant's parts asks it. */
export interface LibraryCalls {
  readonly isMaker: (callee: Expression) => boolean;
  readonly isReader: (callee: Expression) => boolean;
  /** Whether a call of `callee` hands what it is handed to no one: a maker's, or a reader's. */
  readonly keepsNone: (callee: Expression) => boolean;
}

/** The same, read as `reading` says. */
export function libraryCalls(reading: MakersReading): LibraryCalls {
  return {
    isMaker: (callee) => isMaker(callee, reading),
    isReader: (callee) => isReader(callee, reading),
    keepsNone: (callee) => isMaker(callee, reading) || isReader(callee, reading),
  };
}

/** Whether `node` calls something else than `import()`, and the `then` of what that answers. */
function callsElse(node: Node): boolean {
  if (!isCallExpression(node)) {
    return isNewExpression(node) || isTaggedTemplateExpression(node);
  }
  const callee = insideOf(node.expression);
  const isThen =
    isMember(callee) &&
    memberName(callee) === 'then' &&
    isCallExpression(insideOf(callee.expression));
  return !isImport(node) && !isThen;
}

/**
 * Whether `value`, handed to a loader, is a function written there that calls nothing but
 * `import()`, and reads no name but its own (`freeReads`): `() => import('./chart')`, `() =>
 * import('./charts').then((module) => module.Bars)`.
 */
function loadsAlone(value: Expression): boolean {
  const fn = insideOf(value);
  return (
    (isArrowFunction(fn) || isFunctionExpression(fn)) &&
    freeReads(fn).length === 0 &&
    firstIn(
      [fn],
      (node) => (callsElse(node) ? 'calls' : undefined),
      () => false,
    ) === undefined
  );
}

/**
 * Whether `value`, handed to a maker, is no state beside what the module holds by its other names,
 * each of which is judged by its own declaration: a value no code changes or a function written
 * there (`isSettled`); a name of the module's top level, an import among them, or a member of one;
 * another maker's answer, `memo(forwardRef(…))`; and, of `literals`, an object or a list written
 * there of such, which the maker alone holds. None of a global's, nor of what any other call
 * answers.
 */
function isApart(value: Expression, literals: boolean, reading: MakersReading): boolean {
  const inner = insideOf(value);
  if (isSettled(inner)) {
    return true;
  }
  if (isCallExpression(inner)) {
    return answersNone(inner, reading);
  }
  if (isArrayLiteralExpression(inner) || isObjectLiteralExpression(inner)) {
    const held = isArrayLiteralExpression(inner)
      ? inner.elements.map((each) => (isSpreadElement(each) ? each.expression : each))
      : memberValues(inner);
    return literals && held?.every((each) => isApart(each, literals, reading)) === true;
  }
  const root = rootOf(inner);
  return root !== undefined && topDeclarationOf(root) !== undefined;
}

/** Whether `call`, which a module's top level makes, answers no state (see above): a maker's. */
function answersNone(call: CallExpression, reading: MakersReading): boolean {
  const { arguments: handed, expression: callee } = call;
  if (!isMaker(callee, reading)) {
    return false;
  }
  const { from = '', name = '' } = exportCalled(callee) ?? {};
  const [first] = handed;
  if (LOADERS.get(from) === name && (first === undefined || !loadsAlone(first))) {
    return false;
  }
  return handed.every((each) => isApart(each, from !== 'react', reading));
}

/** What `sourceFile` gives the constant `name` of its top level, or exports by default. */
function constantGiven(sourceFile: SourceFile, name: string): Expression | undefined {
  const declared = topLevelOf(sourceFile).get(name);
  if (declared === undefined) {
    const exported = sourceFile.statements.find((each) => isExportAssignment(each));
    return name === 'default' && exported?.isExportEquals !== true
      ? exported?.expression
      : undefined;
  }
  const { parent } = declared;
  return isVariableDeclaration(parent) && parent.name === declared && constantOf(parent)
    ? parent.initializer
    : undefined;
}

/**
 * Whether `name`, of `sourceFile`'s top level — `default`, of what it exports by default — is a
 * constant of a maker's answer (see above): what a shared child and a shell take for no state.
 */
export function isMade(sourceFile: SourceFile, name: string, reading: MakersReading): boolean {
  const given = constantGiven(sourceFile, name);
  const call = given === undefined ? undefined : insideOf(given);
  return call !== undefined && isCallExpression(call) && answersNone(call, reading);
}
