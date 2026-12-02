import { isCallExpression, isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { functionSources } from '../src/compiler/cross-functions.ts';
import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import type { Callees } from '../src/compiler/write-handed-formals.ts';
import { formalBehind } from '../src/compiler/write-handed-origins.ts';

const CALLEES: Callees = {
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

describe('a call with written and unread alternatives', () => {
  it.each([
    {
      what: 'an answer capturing a formal',
      known: '() => original',
      actual: '',
      modes: [true, true],
    },
    {
      what: 'a new shell holding a captured formal',
      known: '() => ({ label: original })',
      actual: '',
      modes: [false, true],
    },
    {
      what: 'the opaque branch receiving a handed formal',
      known: '() => "draft"',
      actual: 'original',
      modes: [true, true],
    },
    {
      what: 'neither source reaching a formal',
      known: '() => "draft"',
      actual: '',
      modes: [false, false],
    },
  ])('retains the shallow and deep origins for $what', ({ known, actual, modes }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'mixed-origins.ts',
      `function read(original: string, fallback: (label?: string) => unknown, flag: boolean) {
        const selected = flag ? ${known} : fallback;
        return selected(${actual});
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined && isCallExpression(answer));
    const { functions, unread } = CALLEES.functionsOf(answer.expression, []);

    expect(functions).toHaveLength(1);
    expect(unread).toBe(true);
    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual(modes);
  });
});
