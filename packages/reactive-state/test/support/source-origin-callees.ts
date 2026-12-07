import { isFunctionDeclaration } from 'typescript/ast';
import { assert, vi } from 'vitest';

import { functionSources } from '../../src/compiler/cross-functions.ts';
import { answersOf } from '../../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../../src/compiler/typescript.ts';
import type { Callees } from '../../src/compiler/write-handed-formals.ts';
import { formalBehind } from '../../src/compiler/write-handed-origins.ts';

export const CALLEES: Callees = {
  functionsOf(callee, keys) {
    const { functions, opaque } = functionSources(callee, keys, 'complete');
    return { functions, unread: opaque };
  },
  classesOf: () => [],
  classesAlone: () => false,
  replacedOn: () => false,
  nativeShadowed: () => false,
  givenOn: vi.fn<Callees['givenOn']>(),
  nativePathOf: vi.fn<Callees['nativePathOf']>(),
  nativeOpen: () => false,
};

/** Shallow and deep parameter origins of the single return from an async source function. */
export function continuationOrigins(body: string): readonly [boolean, boolean] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'continuation.ts', `async function outer(original) { ${body} }`);
  const [fn] = parsed.sourceFile.statements;
  assert(fn !== undefined && isFunctionDeclaration(fn));
  const [answer] = answersOf(fn);
  assert(answer !== undefined);

  return [formalBehind(answer, false, CALLEES), formalBehind(answer, true, CALLEES)];
}
