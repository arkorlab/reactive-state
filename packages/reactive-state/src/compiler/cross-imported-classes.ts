import { type ClassLikeDeclaration, type Expression, isCallExpression } from 'typescript/ast';

import { declaredName } from './cross-declarations.ts';
import { exportedValue, exportsOf } from './cross-exports.ts';
import { functionSources } from './cross-functions.ts';
import { localClasses } from './cross-inheritance.ts';
import { followed } from './cross-write-origins.ts';
import { importedCallableSources } from './cross-write-returns.ts';
import type { WriteReading } from './cross-write-types.ts';
import { factoryAnswerSources, factorySelections } from './factory-answer-sources.ts';
import { receiverSources } from './receiver-sources.ts';
import { isScript } from './typescript.ts';
import { callableAnswers } from './write-call-returns.ts';
import { heldByValue } from './write-origins.ts';

/** A class an imported constructor or extends value selects, retaining its export member path. */
export function importedClasses(
  at: Expression,
  reading: WriteReading,
): readonly ClassLikeDeclaration[] {
  const from = at.getSourceFile().fileName;
  const held = heldByValue(at, []).flatMap((each) =>
    followed(each, from, { reading, seen: new Set() }),
  );
  const classes: ClassLikeDeclaration[] = factorySelections(at).flatMap((selection) => {
    if (!isCallExpression(selection.of)) return [];
    const call = selection.of;
    const callable = functionSources(call.expression);
    const functions = [
      ...callable.functions,
      ...callable.imports.flatMap((edge) => importedCallableSources(edge, from, reading)),
    ];
    return functions.flatMap((fn) => {
      return callableAnswers(fn, selection.awaitedAt.includes(0)).flatMap((answer) => {
        return factoryAnswerSources(
          {
            fn,
            answer,
            call,
            keys: selection.keys,
            awaited: selection.awaitedAt.includes(0),
            awaitedAt: selection.awaitedAt,
          },
          callableAnswers,
        ).flatMap((value) => localClasses(value));
      });
    });
  });
  for (const each of held) {
    if (!isScript(each.holder)) continue;
    const sourceFile = reading.parse(each.holder);
    const names =
      each.name === '*'
        ? sourceFile.statements.flatMap((statement) =>
            exportsOf(statement).map((item) => item.name),
          )
        : [each.name];
    for (const candidate of names) {
      const declared = declaredName(sourceFile, candidate) ?? exportedValue(sourceFile, candidate);
      if (declared === undefined) continue;
      // Namespace exports were consumed by originsOf; this path selects the exported value.
      const selected = receiverSources(declared, each.path);
      classes.push(...selected.flatMap((value) => localClasses(value)));
    }
  }
  return classes;
}
