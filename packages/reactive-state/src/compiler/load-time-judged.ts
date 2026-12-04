import {
  type Expression,
  isEnumDeclaration,
  isIdentifier,
  isModuleDeclaration,
  isVariableStatement,
  type SourceFile,
  type VariableDeclaration,
} from 'typescript/ast';

import {
  boundKinds,
  forgotten,
  isPrimitive,
  type Kind,
  type Reading,
  valueKind,
  widen,
  widened,
} from './language-values.ts';
import { isConstant } from './statements.ts';

/**
 * What each constant and `enum` of a module's top level holds, as what it runs as it loads is read
 * (`language-values.ts` tells what each value is): what it is declared of, in their order, widened
 * by what the module writes into it, anywhere, until no more is written.
 */

/** Whether `enum`'s every member is written as a literal, or not at all. */
function isLiteralEnum(members: readonly { readonly initializer?: Expression }[]): boolean {
  return members.every((each) => each.initializer === undefined || isPrimitive(each.initializer));
}

/**
 * The names the namespaces of `sourceFile`'s top level declare: an `enum` of one of them holds
 * what the namespace gives it too, a function among it — `Queries.make()` of
 * `namespace Queries { export function make() { … } }` beside `enum Queries { … }`.
 */
function namespacesOf(sourceFile: SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (isModuleDeclaration(statement) && isIdentifier(statement.name)) {
      names.add(statement.name.text);
    }
  }
  return names;
}

/** Judges the names `declarations`, of a `const` of the top level, bind (`judgeOnce`). */
function judgeConstants(
  declarations: readonly VariableDeclaration[],
  reading: Reading,
  forced: ReadonlyMap<string, Kind>,
): void {
  for (const declaration of declarations) {
    const found = new Map<string, Kind>();
    const held =
      declaration.initializer === undefined
        ? 'application'
        : valueKind(declaration.initializer, reading);
    boundKinds(declaration.name, held, reading, found);
    for (const [name, kind] of found) {
      reading.judged.set(name, widened(kind, forced.get(name)));
    }
  }
}

/**
 * Judges each constant and `enum` of `sourceFile`'s top level in its order (`Reading.judged`), so
 * that no reading of one follows another down: what it is declared of, widened by what `forced`
 * says the module writes into it. An `enum` is harmless of literals alone: none a namespace shares
 * its name with, nor one a member of which the module writes what is not harmless.
 */
function judgeOnce(
  sourceFile: SourceFile,
  reading: Reading,
  forced: ReadonlyMap<string, Kind>,
): void {
  reading.judged.clear();
  forgotten(reading);
  const spaces = namespacesOf(sourceFile);
  for (const statement of sourceFile.statements) {
    if (isEnumDeclaration(statement)) {
      const name = statement.name.text;
      // One declared again holds every declaration's members: the application's of any, of all.
      const literal =
        isLiteralEnum(statement.members) &&
        !spaces.has(name) &&
        reading.judged.get(name) !== 'application';
      reading.judged.set(name, widened(literal ? 'harmless' : 'application', forced.get(name)));
    } else if (isVariableStatement(statement) && isConstant(statement, sourceFile)) {
      judgeConstants(statement.declarationList.declarations, reading, forced);
    }
  }
}

/**
 * Judges `sourceFile`'s constants (`judgeOnce`), then again with each widened by what the module
 * writes into it (`writes`), until none is widened more: `const TABLE = new Map()` stays harmless
 * of `TABLE.set('a', 1)`, `const queries = {}` is none of `queries.published = () => orm.select()`,
 * and one a builder's class is written into may hold it. Within a turn, a constant widened is read
 * so by the writes after it, in one turn in the order the module's writes were found and in the
 * next the other way: a chain of writes, each of the one after it or before it, widens in a turn
 * or two.
 */
export function judge(
  sourceFile: SourceFile,
  reading: Reading,
  writes: ReadonlyMap<string, readonly Expression[]>,
): void {
  const forced = new Map<string, Kind>();
  const forwards = [...writes];
  const backwards = forwards.toReversed();
  const widening = (name: string, kind: Kind): void => {
    reading.judged.set(name, widened(reading.judged.get(name) ?? 'application', kind));
    forgotten(reading);
  };
  let turn = 0;
  do {
    judgeOnce(sourceFile, reading, forced);
    turn += 1;
  } while (widen(turn % 2 === 0 ? backwards : forwards, forced, reading, widening));
  forgotten(reading);
}
