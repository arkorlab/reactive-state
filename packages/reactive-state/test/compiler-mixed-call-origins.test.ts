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

describe('origins of values reached through a source generator', () => {
  it.each([
    {
      what: 'a yielded enclosing parameter',
      body: 'function* values() { yield original; } for (const item of values()) return item;',
      expected: true,
    },
    {
      what: 'a generator expression with a captured value',
      body: 'const values = function* () { yield original; }; const iterator = values(); for (const item of iterator) return item;',
      expected: true,
    },
    {
      what: 'a delegated array of values',
      body: 'function* values() { yield* [original]; } for (const item of values()) return item;',
      expected: true,
    },
    {
      what: 'a yielded generator parameter',
      body: 'function* values(input) { yield input; } for (const item of values(original)) return item;',
      expected: true,
    },
    {
      what: 'a newly allocated generator argument',
      body: 'function* values(input) { yield input; } for (const item of values({})) return item;',
      expected: false,
    },
    {
      what: 'an async generator consumed by for await',
      body: 'async function* values() { yield original; } for await (const item of values()) return item;',
      expected: true,
    },
    {
      what: 'a nested generator whose iterator stays unused',
      body: 'function* values() { function* nested() { yield original; } yield {}; } for (const item of values()) return item;',
      expected: false,
    },
    {
      what: 'a generator iterator acquired without consuming its yields',
      body: 'function* values() { yield original; } return values();',
      expected: false,
    },
  ])('traces $what', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'generator-origins.ts',
      `async function outer(original) { ${body} }`,
    );
    const [outer] = parsed.sourceFile.statements;
    assert(outer !== undefined && isFunctionDeclaration(outer));
    const [answer] = answersOf(outer);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('return origins of an invoked bound function', () => {
  it.each([
    {
      what: 'the captured argument of a constant bound function',
      body: 'function take(v) { return v; } const read = take.bind(null, original); return read();',
      modes: [true, true],
    },
    {
      what: 'the captured argument through a constant alias',
      body: 'function take(v) { return v; } const one = take.bind(null, original); const read = one; return read();',
      modes: [true, true],
    },
    {
      what: 'the supplied argument of an immediately invoked bound function',
      body: 'function take(v) { return v; } return take.bind(null)(original);',
      modes: [true, true],
    },
    {
      what: 'a captured receiver returned as this',
      body: 'function take() { return this; } const read = take.bind(original); return read();',
      modes: [true, true],
    },
    {
      what: 'a captured receiver unused by an identity function',
      body: 'function take(v) { return v; } const read = take.bind(original, {}); return read();',
      modes: [false, false],
    },
    {
      what: 'an extra argument ignored by an identity function',
      body: 'function take(v) { return v; } const read = take.bind(null, {}); return read(original);',
      modes: [false, false],
    },
    {
      what: 'a captured argument unused by a function returning its receiver',
      body: 'function take() { return this; } const read = take.bind({}, original); return read();',
      modes: [false, false],
    },
    {
      what: 'a fresh answer from a function with a captured argument',
      body: 'function take(v) { return {}; } const read = take.bind(null, original); return read();',
      modes: [false, false],
    },
    {
      what: 'a fresh captured argument',
      body: 'function take(v) { return v; } const read = take.bind(null, {}); return read();',
      modes: [false, false],
    },
    {
      what: 'a default skipped by a captured value',
      body: 'function take(v = original) { return v; } const read = take.bind(null, {}); return read();',
      modes: [false, false],
    },
    {
      what: 'a default reached when a bound call supplies no value',
      body: 'function take(v = original) { return v; } const read = take.bind(null); return read();',
      modes: [true, true],
    },
    {
      what: 'a literal shell containing a captured value',
      body: 'function take(v) { return { record: v }; } const read = take.bind(null, original); return read();',
      modes: [false, true],
    },
  ])('traces $what', ({ body, modes }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'bound-answer.ts', `function outer(original) { ${body} }`);
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual(modes);
  });
});
