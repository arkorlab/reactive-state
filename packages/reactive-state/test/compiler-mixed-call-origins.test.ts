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
      what: 'a yield inside a statically untaken branch',
      body: 'function* values() { if (false) yield original; yield {}; } for (const item of values()) return item;',
      expected: false,
    },
    {
      what: 'a yield after both alternatives exit',
      body: 'function* values() { yield {}; if (flag) return; else throw 1; yield original; } for (const item of values()) return item;',
      expected: false,
    },
    {
      what: 'a yield after an unconditional return',
      body: 'function* values() { yield {}; return; yield original; } for (const item of values()) return item;',
      expected: false,
    },
    {
      what: 'a yield in a short-circuited operand',
      body: 'function* values() { false && (yield original); yield {}; } for (const item of values()) return item;',
      expected: false,
    },
    {
      what: 'a yield in a loop with a false condition',
      body: 'function* values() { for (; false;) yield original; yield {}; } for (const item of values()) return item;',
      expected: false,
    },
    {
      what: 'a yield protected by an unknown runtime condition',
      body: 'function* values() { if (flag) yield original; yield {}; } for (const item of values()) return item;',
      expected: true,
    },
    {
      what: 'a yield after an earlier suspension in an async generator',
      body: 'async function* values() { await ready; yield original; } for await (const item of values()) return item;',
      expected: true,
    },
    {
      what: 'a yield in a finally block before an early return takes effect',
      body: 'function* values() { try { return; } finally { yield original; } } for (const item of values()) return item;',
      expected: true,
    },
    {
      what: 'a yield in the evaluated key of a nested method',
      body: 'function* values() { ({ [yield original]() {} }); } for (const item of values()) return item;',
      expected: true,
    },
    {
      what: 'a yield in the condition even if the loop body never executes',
      body: 'function* values() { for (; (yield original, false);) {} } for (const item of values()) return item;',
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
      what: 'a receiver supplied by a spread at bind time',
      body: 'function read() { return this; } const run = read.bind(...original); return run();',
      modes: [true, true],
    },
    {
      what: 'a receiver after a possibly empty spread at bind time',
      body: 'function read() { return this; } const run = read.bind(...maybe, original); return run();',
      modes: [true, true],
    },
    {
      what: 'a source after the first fixed bind slot',
      body: 'function read() { return this; } const run = read.bind(...maybe, {}, original); return run();',
      modes: [false, false],
    },
    {
      what: 'a spread supplied only to the later invocation',
      body: 'function read() { return this; } const run = read.bind(); return run(...original);',
      modes: [false, false],
    },
    {
      what: 'an unread bound spread passed to a function returning fresh data',
      body: 'function read() { return {}; } const run = read.bind(...original); return run();',
      modes: [false, false],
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

describe('return origins of native array mappers', () => {
  it.each([
    ['captured value', 'return [0].map(() => original)[0];', true],
    ['fresh value', 'return [0].map(() => ({}))[0];', false],
    ['result length', 'return [0].map(() => original).length;', false],
    [
      'captured array length',
      'const mapped = [0].map(() => original); return mapped.length;',
      false,
    ],
    [
      'mixed native and own map',
      'const xs = flag ? [0] : { map(cb) { return [{}]; } }; return xs.map(() => original)[0];',
      true,
    ],
    ['missing result slot', 'return [0].map(() => original)[2];', false],
    ['selected source slot', 'return [0, original].map((value) => value)[0];', false],
    ['selected fresh shell', 'return [0].map(() => ({ value: original }))[0];', false],
    ['held shell member', 'return [0].map(() => ({ value: original }))[0].value;', true],
    ['callback index', 'return [original].map((_value, index) => index)[0];', false],
    ['callback receiver', 'return [0].map(function () { return this; }, original)[0];', true],
    ['fresh callback receiver', 'return [0].map(function () { return this; }, {})[0];', false],
    ['forwarded input', 'return [original].map((entry) => entry)[0];', true],
    ['discarded input', 'return [original].map(() => ({}))[0];', false],
    ['new array identity', 'return [0].map(() => original);', false],
    ['empty source', 'return [].map(() => original)[0];', false],
    [
      'nonempty source alias',
      'const xs = [0]; const project = () => original; return xs.map(project)[0];',
      true,
    ],
    ['flat-mapped value', 'return [0].flatMap(() => [original])[0];', true],
    [
      'erased receiver annotation',
      'return [original].flatMap(function (this: void, _value, _index, source) { return source; })[0];',
      true,
    ],
    [
      'rest holding the third input',
      'return [original].flatMap((_value, _index, ...tail) => tail)[0];',
      false,
    ],
    [
      'rebound callback source',
      'return [original].flatMap((_value, _index, source) => { source = []; return source; })[0];',
      false,
    ],
    [
      'borrowed flatMap on a named array-like',
      'const records = { 0: original, length: 1 }; return Array.prototype.flatMap.call(records, (_v, _i, source) => source)[0];',
      false,
    ],
    [
      'flat-mapped source element',
      'return [original].flatMap((_value, _index, source) => source)[0];',
      true,
    ],
    ['mapped source array', 'return [original].map((_value, _index, source) => source)[0];', false],
    [
      'wrapped flat-mapped source',
      'return [original].flatMap((_value, _index, source) => [source])[0];',
      false,
    ],
    [
      'wrapped source element',
      'return [original].flatMap((_value, _index, source) => [source])[0][0];',
      true,
    ],
    [
      'flat-mapped fresh source position',
      'return [{}, original].flatMap((_value, _index, source) => source)[2];',
      false,
    ],
    [
      'repeated flat-mapped source position',
      'return [{}, original].flatMap((_value, _index, source) => source)[3];',
      true,
    ],
    [
      'absent flat-mapped source position',
      'return [original].flatMap((_value, _index, source) => source)[1];',
      false,
    ],
    [
      'flat-mapped sparse source',
      'return [, original].flatMap((_value, _index, source) => source)[0];',
      true,
    ],
    [
      'flat-mapped alias of the source',
      'return [original].flatMap((_value, _index, source) => { const list = source; return list; })[0];',
      true,
    ],
    [
      'possibly flat-mapped source',
      'return [original].flatMap((_value, _index, source) => flag ? source : [{}])[0];',
      true,
    ],
    [
      'borrowed flatMap on plain array-like data',
      'return Array.prototype.flatMap.call({ 0: original, length: 1 }, (_value, _index, source) => source)[0];',
      false,
    ],
    [
      'unresolved flat-mapped source',
      'return [0, ...unknown, original].flatMap((_value, _index, source) => source)[2];',
      true,
    ],
    ['factory mapper', 'return Array.from([0], () => original)[0];', true],
    ['borrowed mapper', 'return Array.prototype.map.call([0], () => original)[0];', true],
    [
      'reflected mapper',
      'return Reflect.apply(Array.prototype.map, [0], [() => original])[0];',
      true,
    ],
    ['opaque callback', 'return [0].map(external)[0];', true],
    ['conditional callback', 'return [0].map(flag ? () => original : () => ({}))[0];', true],
    [
      'own map',
      'const box = { map(fn) { return [{}]; } }; return box.map(() => original)[0];',
      false,
    ],
  ] as const)('traces %s', (_what, body, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'mapper-origins.ts',
      `function outer(original, flag) { ${body} }`,
    );
    const [outer] = parsed.sourceFile.statements;
    assert(outer !== undefined && isFunctionDeclaration(outer));
    const [answer] = answersOf(outer);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});
