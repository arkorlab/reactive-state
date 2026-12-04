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

describe('keys and members retained by native Map.groupBy', () => {
  it.each([
    ['captured key', 'return Map.groupBy([0], () => original);', true],
    ['fresh key', 'return Map.groupBy([0], () => ({}));', false],
    ['empty constant iterable', 'const xs = []; return Map.groupBy(xs, () => original);', false],
    [
      'formerly empty iterable',
      'const xs = []; xs.push(0); return Map.groupBy(xs, () => original);',
      true,
    ],
    ['empty string', "return Map.groupBy('', () => original);", false],
    ['sparse array default', 'return Map.groupBy([,], (value = original) => value);', true],
    [
      'map constructor alias',
      'const Groups = Map; return Groups.groupBy([0], () => original);',
      true,
    ],
    ['rest index is supplied', 'return Map.groupBy([0], (_v, ...[i = original]) => i);', false],
    [
      'leading rest index is supplied',
      'return Map.groupBy([0], (...[, i = original]) => i);',
      false,
    ],
    [
      'rest default past index',
      'return Map.groupBy([0], (_v, ...[, extra = original]) => extra);',
      true,
    ],
    [
      'leading rest default past index',
      'return Map.groupBy([0], (...[, , extra = original]) => extra);',
      true,
    ],
    ['leading rest known value', 'return Map.groupBy([0], (...[v = original]) => v);', false],
    [
      'leading rest absent value',
      'return Map.groupBy([undefined], (...[v = original]) => v);',
      true,
    ],
    [
      'unknown value with supplied rest index',
      'return Map.groupBy(external, (...[, i = original]) => i);',
      false,
    ],
    [
      'unknown value with second-position rest index',
      'return Map.groupBy(external, (_v, ...[i = original]) => i);',
      false,
    ],
    [
      'unknown value with a default',
      'return Map.groupBy(external, (...[v = original]) => v);',
      true,
    ],
    [
      'unknown value with a later default',
      'return Map.groupBy(external, (...[, , extra = original]) => extra);',
      true,
    ],
    ['nested rest index', 'return Map.groupBy([0], (...[, ...[i = original]]) => i);', false],
    [
      'later default reads the supplied index',
      'return Map.groupBy([0], (_v, i, [k = original] = [i]) => k);',
      false,
    ],
    [
      'later default reads the unknown supplied value',
      'return Map.groupBy(external, (v, _i, [k = original] = [v]) => k);',
      true,
    ],
    [
      'rest object numeric index',
      'return Map.groupBy([0], (_v, ...{0: i = original}) => i);',
      false,
    ],
    [
      'rest object absent numeric key',
      'return Map.groupBy([0], (_v, ...{1: i = original}) => i);',
      true,
    ],
    [
      'unknown element with null fallback read later',
      'return Map.groupBy(external, (v = null, _i, { key = original } = v) => key);',
      true,
    ],
    [
      'unknown element with present key fallback read later',
      'return Map.groupBy(external, (v = { key: 0 }, _i, { key = original } = v) => key);',
      true,
    ],
    [
      'unknown element forwarded through another default',
      'return Map.groupBy(external, (v = null, _i, next = v, { key = original } = next) => key);',
      true,
    ],
    [
      'unknown element inside a leading rest read later',
      'return Map.groupBy(external, (...[v = null, _i, { key = original } = v]) => key);',
      true,
    ],
    [
      'unknown element destructured before a later default',
      'return Map.groupBy(external, ({ v = null } = {}, _i, { key = original } = v) => key);',
      true,
    ],
    [
      'known nullish element stops the later pattern',
      'return Map.groupBy([null], (v = {}, _i, { key = original } = v) => key);',
      false,
    ],
    [
      'omitted element uses its null fallback',
      'return Map.groupBy([undefined], (v = null, _i, { key = original } = v) => key);',
      false,
    ],
    [
      'known supplied object can use later fallback',
      'return Map.groupBy([{}], (v = null, _i, { key = original } = v) => key);',
      true,
    ],
    [
      'known supplied value skips its own fallback',
      'return Map.groupBy([{ key: 0 }], (v = original, _i, next = v) => next);',
      false,
    ],
    ['invalid selector', 'return Map.groupBy([0], 0);', false],
    ['captured member', 'return Map.groupBy([original], () => 0);', true],
    ['fresh input as key', 'return Map.groupBy([{}], (item) => item);', false],
    ['nested capture in a key', 'return Map.groupBy([0], () => ({ key: original }));', true],
    ['uncalled key selector', 'return Map.groupBy([], () => original);', false],
    ['unknown callback', 'return Map.groupBy([0], opaque);', true],
    [
      'spread argument tuple',
      'const args = [[0], () => original]; return Map.groupBy(...args);',
      true,
    ],
    ['aliased native', 'const group = Map.groupBy; return group([0], () => original);', true],
    ['borrowed native', 'return Reflect.apply(Map.groupBy, null, [[0], () => original]);', true],
    ['ignored extra argument', 'return Map.groupBy([0], () => 0, original);', false],
    ['present callback value', 'return Map.groupBy([0], (value = original) => value);', false],
    [
      'missing callback value',
      'return Map.groupBy([undefined], (value = original) => value);',
      true,
    ],
    [
      'present callback index',
      'return Map.groupBy([0], (_value, index = original) => index);',
      false,
    ],
    [
      'omitted callback argument',
      'return Map.groupBy([0], (_value, _index, extra = original) => extra);',
      true,
    ],
    [
      'shadowed global',
      'const Map = { groupBy() { return {}; } }; return Map.groupBy([0], () => original);',
      false,
    ],
  ] as const)('traces %s', (_label, body, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'grouped-origins.ts', `function outer(original) { ${body} }`);
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual([false, expected]);
  });
});

describe('mutated shells returned from Promise continuations', () => {
  it.each([
    [
      'direct fresh successful binding',
      'return { item: {} };',
      '({item: {}}) => original',
      true,
      true,
    ],
    [
      'unchanged successful direct capture',
      'const box = { item: {} }; return box;',
      '() => original',
      true,
      true,
    ],
    [
      'changed to an object',
      'const box = { item: null }; box.item = {}; return box;',
      '({item: {}}) => original',
      true,
      true,
    ],
    [
      'conditionally changed to an object',
      'const box = { item: null }; if (flag) box.item = {}; return box;',
      '({item: {}}) => original',
      true,
      true,
    ],
    [
      'mutation through a local alias',
      'const box = { item: null }; const alias = box; alias.item = {}; return box;',
      '({item: {}}) => original',
      true,
      true,
    ],
    [
      'returning the alias',
      'const box = { item: null }; const alias = box; box.item = {}; return alias;',
      '({item: {}}) => original',
      true,
      true,
    ],
    [
      'mutated array entry',
      'const list = [null]; list[0] = {}; return list;',
      '([{}]) => original',
      true,
      true,
    ],
    [
      'unchanged failing binding',
      'const box = { item: null }; return box;',
      '({item: {}}) => original',
      false,
      false,
    ],
    [
      'unchanged successful binding',
      'const box = { item: {} }; return box;',
      '({item: {}}) => original',
      true,
      true,
    ],
    [
      'handler returns fresh data',
      'const box = { item: null }; box.item = {}; return box;',
      '({item: {}}) => ({})',
      false,
      false,
    ],
    [
      'later assignment supplies the selected input',
      'const box = { item: {} }; box.item = original; return box;',
      'box => box.item',
      true,
      true,
    ],
    [
      'assignment to sibling leaves selected field fresh',
      'const box = { item: {}, other: {} }; box.other = original; return box;',
      'box => box.item',
      false,
      false,
    ],
    [
      'whole returned allocation stays fresh',
      'const box = { item: {} }; box.item = original; return box;',
      'box => box',
      false,
      true,
    ],
    [
      'opaque caller may replace the selected field',
      'const box = { item: null }; adjust(box); return box;',
      '({item: {}}) => original',
      true,
      true,
    ],
  ] as const)('%s', (...[, make, handler, shallow, deep]) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'changed-promise.ts',
      `async function read(original, flag) { return await Promise.resolve(0).then(() => { ${make} }).then(${handler}); }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual([shallow, deep]);
  });
});

describe('awaited answers of Promise continuations', () => {
  it.each([
    [
      'ordinary default use omitted value selects a captured formal default',
      'const task=flag?Promise.resolve(1):{then(x=original){return x}};return await task.then();',
      true,
      true,
    ],
    [
      'ordinary default use omitted value selects a fresh formal default',
      'const task=flag?Promise.resolve(1):{then(x={}){return x}};return await task.then();',
      false,
      false,
    ],
    [
      'ordinary default use omitted value selects a boxed formal default',
      'const task=flag?Promise.resolve(1):{then(x={data:original}){return x}};return await task.then();',
      false,
      true,
    ],
    [
      'ordinary default use default may select a previous supplied parameter',
      'const task=flag?Promise.resolve(1):{then(first,second=first){return second}};return await task.then(original,undefined);',
      true,
      true,
    ],
    [
      'ordinary default use default may select a previous fresh parameter',
      'const task=flag?Promise.resolve(1):{then(first,second=first){return second}};return await task.then({},undefined);',
      false,
      false,
    ],
    [
      'ordinary branch review spread-source then method',
      'const methods={then(resolve){resolve(original)}};const task=flag?Promise.resolve(1):{async then(){return {...methods}}};return await task.then(()=>({}));',
      true,
      true,
    ],
    [
      'ordinary branch review plain spread supplies no then method',
      'const fields={label:2};const task=flag?Promise.resolve(1):{async then(){return {...fields}}};return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'ordinary branch review overwritten spread then is data',
      'const methods={then(resolve){resolve(original)}};const task=flag?Promise.resolve(1):{async then(){return {...methods,then:0}}};return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'ordinary branch review selected formal defaults to a capture',
      'const task=flag?Promise.resolve(1):{then(x=original){return x}};return await task.then(undefined);',
      true,
      true,
    ],
    [
      'ordinary branch review provided value skips formal default',
      'const task=flag?Promise.resolve(1):{then(x=original){return x}};return await task.then({});',
      false,
      false,
    ],
    [
      'ordinary branch review selected formal defaults to fresh data',
      'const task=flag?Promise.resolve(1):{then(x={}){return x}};return await task.then(undefined);',
      false,
      false,
    ],
    [
      'ordinary branch review captured shell in selected default',
      'const task=flag?Promise.resolve(1):{then(x={value:original}){return x}};return await task.then(undefined);',
      false,
      true,
    ],
    [
      'ordinary branch review opaque receiver of a mixed Promise union',
      'type Cached={then(cb:()=>object):object};const task:Promise<number>|Cached=loadTask();return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'ordinary branch review opaque mixed alias with boxed callback',
      'type Cached={then(cb:()=>object):object};type Task=Promise<number>|Cached;const task:Task=loadTask();return await task.then(()=>({data:original}));',
      false,
      true,
    ],
    [
      'ordinary branch review opaque mixed receiver with fresh callback',
      'type Cached={then(cb:()=>object):object};const task:Promise<number>|Cached=loadTask();return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'ordinary branch review source-visible ordinary branch with mixed annotation',
      'type Cached={then(cb:()=>object):object};const task:Promise<number>|Cached={then(){return {}}};return await task.then(()=>original);',
      false,
      false,
    ],
    [
      'ordinary branch review source-visible ordinary result carrying input',
      'type Cached={then(cb:()=>object):object};const task:Promise<number>|Cached={then(){return original}};return await task.then(()=>({}));',
      true,
      true,
    ],
    [
      'async return selection throwing ternary guard',
      'const task=flag?Promise.resolve(1):{async then(){return decide()?{}:{}}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'async return selection throwing logical and guard',
      'const task=flag?Promise.resolve(1):{async then(){return decide()&&{}}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'async return selection throwing logical or guard',
      'const task=flag?Promise.resolve(1):{async then(){return decide()||{}}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'async return selection throwing nullish guard',
      'const task=flag?Promise.resolve(1):{async then(){return decide()??{}}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'async return selection nested throwing guard',
      'const task=flag?Promise.resolve(1):{async then(){return flag?(decide()?{}:{}):{}}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'async return selection ordinary quiet guard',
      'const task=flag?Promise.resolve(1):{async then(){return flag?{}:{}}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'async return selection dead guard in nested branch',
      'const task=flag?Promise.resolve(1):{async then(){return false?(decide()?{}:{}):{}}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'async return selection quiet explicitly false guard',
      'const task=flag?Promise.resolve(1):{async then(){return false&&decide()}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'ordinary return review nested fulfilled native chain',
      'const task=flag?Promise.reject(1):{then(){return Promise.resolve(0).then(()=>({}))}};return await task.then(()=>({})).then(()=>original);',
      true,
      true,
    ],
    [
      'ordinary return review nested rejected chain',
      'const task=flag?Promise.resolve(1):{then(){return Promise.reject(0).then(()=>({}))}};return await task.then(()=>({})).catch(()=>original);',
      true,
      true,
    ],
    [
      'ordinary return review nested fulfilled dead rejection',
      'const task=flag?Promise.resolve(1):{then(){return Promise.resolve(0).then(()=>({}))}};return await task.then(()=>({})).catch(()=>original);',
      false,
      false,
    ],
    [
      'ordinary return review fresh this returned raw',
      'const task=flag?Promise.resolve(1):{then(){return this}};return task.then(()=>({}));',
      false,
      false,
    ],
    [
      'ordinary return review fresh this returned raw with captured field',
      'const task=flag?Promise.resolve(1):{item:original,then(){return this}};return task.then(()=>({}));',
      false,
      true,
    ],
    [
      'ordinary return review shared function distinguishes actual receivers',
      'function method(){return this}const task=flag?Promise.resolve(1):other?{then:method}:{item:original,then:method};return task.then(()=>({}));',
      false,
      true,
    ],
    [
      'ordinary return review ordinary returns supplied fresh argument',
      'const task=flag?Promise.resolve(1):{then(x){return x}};return task.then({});',
      false,
      false,
    ],
    [
      'ordinary return review ordinary returns supplied captured argument',
      'const task=flag?Promise.resolve(1):{then(x){return x}};return task.then(original);',
      true,
      true,
    ],
    [
      'ordinary return review async return assimilates a thenable',
      'const task=flag?Promise.resolve(1):{async then(){return {then(resolve){resolve(original)}}}};return await task.then(()=>({}));',
      true,
      true,
    ],
    [
      'ordinary return review async return with data named then stays ordinary',
      'const task=flag?Promise.resolve(1):{async then(){return {then:1}}};return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'ordinary return review ordinary generator yields its captured argument',
      'const task=flag?Promise.resolve(1):{*then(){yield original}};return await task.then(()=>({}));',
      false,
      true,
    ],
    [
      'ordinary return review ordinary generator yields fresh values',
      'const task=flag?Promise.resolve(1):{*then(){yield {}}};return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'ordinary return review ordinary async generator yields its capture',
      'const task=flag?Promise.resolve(1):{async *then(){yield original}};return await task.then(()=>({}));',
      false,
      true,
    ],
    [
      'ordinary return review async method throws a promise adopted by identity catch',
      'const task=flag?Promise.resolve(1):{async then(){throw Promise.resolve().then(()=>original)}};return await task.then(()=>({})).catch(reason=>reason);',
      true,
      true,
    ],
    [
      'ordinary return review async method throws a promise ignored by catch',
      'const task=flag?Promise.resolve(1):{async then(){throw Promise.resolve().then(()=>original)}};return await task.then(()=>({})).catch(()=>({}));',
      false,
      false,
    ],
    [
      'intersected receiver augmented promise returns capture',
      'const task: Promise<number> & {tag:string}=loadTask(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'intersected receiver both union arms promise constituents',
      'type Task=({tag:string}&Promise<number>) | (PromiseLike<number>&{id:number}); const task: Task=loadTask(); return await task.then(()=>({item:original}));',
      false,
      true,
    ],
    [
      'intersected receiver member selects augmented nullable alias',
      'type Labeled<T>=T & {tag:string}; const state:{task: Labeled<Promise<number>>|undefined}=loadState(); return await state.task?.then(()=>original);',
      true,
      true,
    ],
    [
      'intersected receiver guarantees promise beyond a mixed sibling',
      'type Cached={then(callback:()=>object):object}; type Tagged={id:number}; const task: (Cached | Tagged) & Promise<number>=loadTask(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'intersected receiver mixed union inside a tag may be a native Promise',
      'type Cached={then(callback:()=>object):object}; const task: (Promise<number>|Cached) & {tag:string}=loadTask(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'intersected receiver alongside a source union arm may be native',
      'type Cached={then(callback:()=>object):object}; const task: (Promise<number>&{tag:string}) | Cached=loadTask(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'intersected receiver handlers return fresh',
      'const task: {tag:string} & Promise<number>=loadTask(); return await task.then(()=>({}),()=>({}));',
      false,
      false,
    ],
    [
      'nullable receiver optional undefined promise returns capture',
      'const task: Promise<number> | undefined=loadTask(); return await task?.then(()=>original);',
      true,
      true,
    ],
    [
      'nullable receiver optional null promise returns boxed capture',
      'const task: null | Promise<number>=loadTask(); return await task?.then(()=>({item:original}));',
      false,
      true,
    ],
    [
      'nullable receiver optional generic alias preserves rejection callback',
      'type Maybe<T>=T|null|undefined; const task: Maybe<Promise<number>>=loadTask(); return await task?.catch(()=>original);',
      true,
      true,
    ],
    [
      'nullable receiver optional member selects native promise',
      'const state:{task: PromiseLike<number>|null}=readState(); return await state.task?.["then"](()=>original);',
      true,
      true,
    ],
    [
      'nullable receiver optional mixed source member preserves own result',
      'type Cached={then(callback:()=>object):object}; const task: Promise<number> | Cached | null=flag ? Promise.resolve(1) : {then(){return original}}; return await task?.then(()=>({}));',
      true,
      true,
    ],
    [
      'nullable receiver optional fresh handlers remain fresh',
      'const task: undefined | Promise<number>=loadTask(); return await task?.then(()=>({}),()=>({}));',
      false,
      false,
    ],
    [
      'nullable receiver definitely absent never invokes handler',
      'const task: Promise<number>|null=null; return await task?.then(()=>original);',
      false,
      false,
    ],
    [
      'nullable receiver entirely nullish type has no native branch',
      'const task: undefined|null=readMissing(); return await task?.then(()=>original);',
      false,
      false,
    ],
    [
      'nullable receiver source-defined optional method stays ordinary',
      'const task: {then(callback:()=>object):object} | null={then(){return {}}}; return await task?.then(()=>original);',
      false,
      false,
    ],
    [
      'mixed subsequent call: runs the second ordinary method',
      'const task = flag ? Promise.resolve(1) : {then(){return {then(){return original}}}};return await task.then(()=>({})).then(()=>({}));',
      true,
      true,
    ],
    [
      'mixed subsequent call: selects the second ordinary method boxed result',
      'const task = flag ? Promise.resolve(1) : {then(){return {then(){return {slot:original}}}}};return await task.then(()=>({})).then(()=>({}));',
      false,
      true,
    ],
    [
      'mixed subsequent call: runs an ordinary catch after returning a holder',
      'const task = flag ? Promise.resolve(1) : {then(){return {catch(){return original}}}};return await task.then(()=>({})).catch(()=>({}));',
      true,
      true,
    ],
    [
      'mixed subsequent call: runs a third ordinary method',
      'const task = flag ? Promise.resolve(1) : {then(){return {then(){return {finally(){return original}}}}}};return await task.then(()=>({})).then(()=>({})).finally(()=>({}));',
      true,
      true,
    ],
    [
      'mixed subsequent call: does not treat input to an ordinary method as a native callback',
      'const task = flag ? Promise.reject(1) : {then(){return {then(){return {}}}}};return await task.then(()=>({})).then(()=>original);',
      false,
      false,
    ],
    [
      'mixed subsequent call: re-enters the native chain after known Promise.resolve',
      'const task = flag ? Promise.resolve(1) : {then(){return {then(){return Promise.resolve(1)}}}};return await task.then(()=>({})).then(()=>({})).then(()=>original);',
      true,
      true,
    ],
    [
      'mixed subsequent call: stops after a missing second method',
      'const task = flag ? Promise.reject(1) : {then(){return {other:original}}};return await task.then(()=>({})).then(()=>original);',
      false,
      false,
    ],
    [
      'mixed returned literal: native factory arguments can throw',
      'const task=flag?Promise.resolve(0):{async then(){return Promise.resolve(0,load())}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed returned literal: quiet native factory arguments do not throw',
      'const task=flag?Promise.resolve(0):{async then(){return Promise.resolve(0,1)}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'mixed returned literal: an object property initializer can fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return {label:load()}}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed returned literal: an object spread can fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return {...load()}}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed returned literal: an array spread can fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return [...load()]}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed returned literal: an async concise callback literal can fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{then:async()=>({label:load()})}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed returned literal: an array entry can fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return [load()]}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed returned literal: a nested literal initializer can fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return {entry:[load()]}}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed returned literal: a primitive field does not fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return {entry:1}}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'mixed returned literal: reading an ordinary parameter does not fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return {entry:original}}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'mixed returned literal: a literal object spread of ordinary fields does not fail',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){return {...{entry:1}}}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'mixed returned literal: a synchronous literal initializer throws before the call returns',
      'type Cached={then(f:()=>object):Promise<unknown>}; const task:Promise<number>|Cached=flag?Promise.resolve(1):{then(){return {entry:load()}}}; return await task.then(()=>({})).then(()=>({}),()=>original);',
      false,
      false,
    ],
    [
      'mixed ordinary shape: exposes the captured member',
      'type Cached = { then(fn:()=>object):Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {async then(){return {slot:original}}};return await task.then(()=>({slot:{inner:{}}})).then(value=>value.slot);',
      true,
      true,
    ],
    [
      'mixed ordinary shape: keeps fresh sibling',
      'type Cached = { then(fn:()=>object):Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {async then(){return {slot:{},other:original}}};return await task.then(()=>({slot:{inner:{}}})).then(value=>value.slot);',
      false,
      false,
    ],
    [
      'mixed ordinary shape: retains the nested shell',
      'type Cached = { then(fn:()=>object):Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {async then(){return {slot:{inner:original}}}};return await task.then(()=>({slot:{inner:{}}})).then(value=>value.slot);',
      false,
      true,
    ],
    [
      'mixed ordinary shape: reads a fresh member of a nested shell',
      'type Cached = { then(fn:()=>object):Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {async then(){return {slot:{inner:{},other:original}}}};return await task.then(()=>({slot:{inner:{}}})).then(value=>value.slot.inner);',
      false,
      false,
    ],
    [
      'mixed ordinary shape: preserves fresh identity',
      'type Cached = { then(fn:()=>object):Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {async then(){return {slot:original}}};return await task.then(()=>({slot:{inner:{}}})).then(value=>value);',
      false,
      true,
    ],
    [
      'mixed source rejection: an async source can throw before the return',
      'type Cached = { then(cb:()=>object):Promise<unknown> };const task:Promise<number>|Cached=flag?Promise.resolve(1):{async then(){load();return 1}};return await task.then(()=>({})).catch(()=>original);',
      true,
      true,
    ],
    [
      'mixed source rejection: a synchronous source can throw before returning a fulfilled promise',
      'type Cached = { then(cb:()=>object):Promise<unknown> };const task:Promise<number>|Cached=flag?Promise.resolve(1):{then(){load();return Promise.resolve(1)}};return await task.then(()=>({})).catch(()=>original);',
      false,
      false,
    ],
    [
      'mixed source rejection: opaque source can return a rejected promise',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : readCached();return await task.then(()=>({})).catch(()=>original);',
      true,
      true,
    ],
    [
      'mixed source rejection: source returns a rejected promise',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){return Promise.reject(1)}};return await task.then(()=>({})).catch(()=>original);',
      true,
      true,
    ],
    [
      'mixed source rejection: source rejection callback can return a boxed capture',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){return Promise.reject(1)}};return await task.then(()=>({})).catch(()=>({slot:original}));',
      false,
      true,
    ],
    [
      'mixed source rejection: source rejects with the captured argument',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){return Promise.reject(original)}};return await task.then(()=>({})).catch(reason=>reason);',
      true,
      true,
    ],
    [
      'mixed source rejection: source rejects with a fresh payload',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){return Promise.reject(1)}};return await task.then(()=>({})).catch(reason=>reason);',
      false,
      false,
    ],
    [
      'mixed source rejection: source always returns a fulfilled promise',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){return Promise.resolve(1)}};return await task.then(()=>({})).catch(()=>original);',
      false,
      false,
    ],
    [
      'mixed source rejection: known native and source rejection outcomes may both be ignored',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){return readCached()}};return await task.then(()=>({})).then(()=>({}),()=>({}));',
      false,
      false,
    ],
    [
      'mixed source rejection: source returns nested rejection alternatives',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){return condition?Promise.reject(1):Promise.resolve(0)}};return await task.then(()=>({})).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'mixed source rejection: an async source method throws after the call returns',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {async then(){throw original}};return await task.then(()=>({})).catch(reason=>reason);',
      true,
      true,
    ],
    ...(
      [
        ['async then(_cb, extra=fail())', '()=>({})', true],
        ['async then(_cb, extra=fail())', '()=>({}), undefined', true],
        ['async then(_cb, extra=fail())', '()=>({}), ()=>0', false],
        ['async then(_cb, extra=0)', '()=>({})', false],
        ['async then(_cb, {tag})', '()=>({})', true],
        ['async then(_cb, {tag=fail()}={})', '()=>({})', true],
        ['async then(_cb, {tag=fail()}={tag:1})', '()=>({})', false],
        ['then(_cb, extra=fail())', '()=>({})', false],
      ] as const
    ).map(([method, given, expected]) => {
      return [
        `async source parameter initialization for ${method} with ${given}`,
        `function fail(){throw 1;} const task=flag ? Promise.resolve(1) : { ${method} { return Promise.resolve(0); } }; return await task.then(${given}).catch(()=>original);`,
        expected,
        expected,
      ] as const;
    }),
    [
      'mixed source rejection: a synchronous source throw ends evaluation before catch',
      'type Cached = { then(callback:()=>object): Promise<unknown> }; const task: Promise<number> | Cached=flag ? Promise.resolve(1) : {then(){throw original}};return await task.then(()=>({})).catch(()=>original);',
      false,
      false,
    ],
    [
      'mixed receiver source method returns the captured input',
      'type CachedResult = {then(callback:()=>object): Promise<object>}; const task: Promise<number> | CachedResult=flag ? Promise.resolve(1) : {then(){return Promise.resolve(original)}}; return await task.then(()=>({}));',
      true,
      true,
    ],
    [
      'mixed receiver ordinary branch returns the boxed input',
      'type CachedResult = {then(callback:()=>object): Promise<object>}; const task: CachedResult | Promise<number>=flag ? {then(){return {slot:original}}} : Promise.resolve(1); return await task.then(()=>({}));',
      false,
      true,
    ],
    [
      'mixed receiver union alias retains a captured source result',
      'type CachedResult = {then(callback:()=>object): Promise<object>}; type Task = Promise<number> | CachedResult; const task: Task=flag ? Promise.resolve(1) : {then(){return original}}; const saved=task; return await saved.then(()=>({}));',
      true,
      true,
    ],
    [
      'mixed receiver native and source branches both return fresh',
      'type CachedResult = {then(callback:()=>object): Promise<object>}; const task: Promise<number> | CachedResult=flag ? Promise.resolve(1) : {then(){return {}}}; return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'mixed receiver discarded source branch cannot run',
      'type CachedResult = {then(callback:()=>object): Promise<object>}; const task: Promise<number> | CachedResult=false ? {then(){return original}} : Promise.resolve(1); return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'mixed receiver native branch returns callback capture',
      'type CachedResult = {then(callback:()=>object): Promise<object>}; const task: Promise<number> | CachedResult=flag ? Promise.resolve(1) : {then(){return {}}}; return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'mixed receiver native union adopts a callback from opaque loaders',
      'type Task=Promise<string> | Promise<number>; const task:Task=flag?readText():readNumber(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'mixed receiver native union has two fresh callbacks',
      'type Task=Promise<string> | Promise<number>; const task:Task=flag?readText():readNumber(); return await task.then(()=>({}),()=>({}));',
      false,
      false,
    ],
    [
      'mixed receiver opaque sibling and native result do not receive capture',
      'type CachedResult = {then(callback:()=>object): Promise<object>}; const task: Promise<number> | CachedResult=flag ? Promise.resolve(1) : readCached(); return await task.then(()=>({}));',
      false,
      false,
    ],
    [
      'typed conditional direct typed loader capture',
      'const task: Promise<number> = loadFirst(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'typed conditional untyped outer and typed inner can fulfill',
      'const inner: Promise<number> = flag ? loadFirst() : loadSecond(); const task=ready ? inner : Promise.reject(1); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'typed conditional untyped outer and typed inner return fresh',
      'const inner: Promise<number> = flag ? loadFirst() : loadSecond(); const task=ready ? inner : Promise.resolve(1); return await task.then(()=>({}),()=>({}));',
      false,
      false,
    ],
    [
      'typed conditional two loaders return a captured value',
      'const task: Promise<number> = flag ? loadFirst() : loadSecond(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'typed conditional two loaders return a boxed capture',
      'const task: Promise<number> = flag ? loadFirst() : loadSecond(); return await task.then(()=>({item: original}));',
      false,
      true,
    ],
    [
      'typed conditional rejection can enter a catch',
      'const task: Promise<number> = flag ? loadFirst() : loadSecond(); return await task.catch(()=>original);',
      true,
      true,
    ],
    [
      'typed conditional unknown branch can reject beside a known resolve',
      'const task: Promise<number> = flag ? Promise.resolve(1) : loadSecond(); return await task.catch(()=>original);',
      true,
      true,
    ],
    [
      'typed conditional unknown branch can fulfill beside a known rejection',
      'const task: Promise<number> = flag ? Promise.reject(1) : loadSecond(); return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'typed conditional nested loaders through a constant alias',
      'const task: Promise<number> = flag ? (ready ? loadFirst() : loadSecond()) : loadThird(); const selected = task; return await selected.then(()=>original);',
      true,
      true,
    ],
    [
      'typed conditional fresh callbacks on both outcomes',
      'const task: Promise<number> = flag ? loadFirst() : loadSecond(); return await task.then(()=>({}),()=>({}));',
      false,
      false,
    ],
    [
      'typed conditional dead loader preserves known settlement',
      'const task: Promise<number> = false ? loadFirst() : Promise.resolve(1); return await task.catch(()=>original);',
      false,
      false,
    ],
    [
      'typed conditional known fulfilled branches keep catch unreachable',
      'const task: Promise<number> = flag ? Promise.resolve(2) : Promise.resolve(1); return await task.catch(()=>original);',
      false,
      false,
    ],
    [
      'typed conditional known rejected branches keep fulfillment unreachable',
      'const task: Promise<number> = flag ? Promise.reject(2) : Promise.reject(1); return await task.then(()=>original);',
      false,
      false,
    ],
    [
      'conditional Promise receivers',
      'return await (flag?Promise.resolve(0):Promise.resolve(1)).then(()=>original);',
      true,
      true,
    ],
    [
      'conditional promise catch never entered',
      'return await (flag?Promise.resolve(0):Promise.resolve(1)).catch(()=>original);',
      false,
      false,
    ],
    [
      'conditional rejection handlers',
      'return await (flag?Promise.reject(0):Promise.reject(1)).then(()=>({})).catch(()=>original);',
      true,
      true,
    ],
    [
      'conditional fulfilled capture forwarded',
      'return await (flag?Promise.resolve(original):Promise.resolve(0)).then(value=>value);',
      true,
      true,
    ],
    [
      'conditional fulfilled values ignored',
      'return await (flag?Promise.resolve(original):Promise.resolve(0)).then(()=>({}));',
      false,
      false,
    ],
    [
      'conditional mixed channels',
      'return await (flag?Promise.resolve(0):Promise.reject(1)).then(()=>({}),()=>original);',
      true,
      true,
    ],
    [
      'read conditional promise constant',
      'const task=flag?Promise.resolve(1):Promise.resolve(2);return await task.then(()=>original);',
      true,
      true,
    ],
    [
      'nested conditional promise aliases',
      'const task=flag?Promise.resolve(0):Promise.reject(0);const chosen=ready?task:Promise.resolve(1);return await chosen.then(()=>({})).catch(()=>original);',
      true,
      true,
    ],
    [
      'dead conditional promise branch',
      'return await (false?Promise.reject(original):Promise.resolve(0)).catch(()=>original);',
      false,
      false,
    ],
    [
      'conditional boxed callback',
      'return await (flag?Promise.resolve(0):Promise.resolve(1)).then(()=>({item:original}));',
      false,
      true,
    ],
    [
      'fresh result from conditional promises',
      'return await (flag?Promise.resolve(0):Promise.resolve(1)).then(()=>({}));',
      false,
      false,
    ],
    [
      'conditional promise and source sibling',
      'return await (flag?Promise.resolve(0):{then(){return {}}}).then(()=>original);',
      true,
      true,
    ],
    [
      'local thenables are ordinary',
      'const left={then(){return {}}},right={then(){return {}}};return await (flag?left:right).then(()=>original);',
      false,
      false,
    ],
    [
      'yield then bare return',
      'return await Promise.resolve(0).then(function*(){yield original;return;});',
      false,
      true,
    ],
    [
      'yield and fall through',
      'return await Promise.resolve(0).then(function*(){yield original;});',
      false,
      true,
    ],
    [
      'iterator final return value',
      'return await Promise.resolve(0).then(function*(){return original;});',
      false,
      true,
    ],
    [
      'unused iterator input',
      'return await Promise.resolve(original).then(function*(){yield 0;});',
      false,
      false,
    ],
    [
      'forwarded iterator input',
      'return await Promise.resolve(original).then(function*(value){yield value;});',
      false,
      true,
    ],
    [
      'fresh iterator propagates',
      'return await Promise.resolve(0).then(function*(){yield original;}).then(it=>it);',
      false,
      true,
    ],
    [
      'iterator body throw deferred',
      'return await Promise.resolve(0).then(function*(){throw original;}).catch(()=>original);',
      false,
      false,
    ],
    [
      'async iterator body throw deferred',
      'return await Promise.resolve(0).then(async function*(){throw original;}).catch(()=>original);',
      false,
      false,
    ],
    [
      'rejected input recovered with an iterator',
      'return await Promise.reject(0).catch(function*(){yield original;});',
      false,
      true,
    ],
    [
      'generator binding failure',
      'return await Promise.resolve(null).then(function*({}){yield 0;}).catch(()=>original);',
      true,
      true,
    ],
    [
      'defaulted yield argument',
      'return await Promise.resolve().then(function*(value=original){yield value;});',
      false,
      true,
    ],
    [
      'unreached iterator yield',
      'return await Promise.resolve(0).then(function*(){if(false)yield original;yield 0;});',
      false,
      false,
    ],
    [
      'async iterator yields captured input',
      'return await Promise.resolve(0).then(async function*(){yield original;});',
      false,
      true,
    ],
    [
      'cleanup iterator does not reject',
      'return await Promise.resolve(original).finally(function*(){throw 0;});',
      true,
      true,
    ],
    [
      'unused default after a fresh iterator',
      'return await Promise.resolve(0).then(function*(){}).then((value=original)=>value);',
      false,
      false,
    ],
    [
      'binding computed property read',
      'return await Promise.resolve({}).then(({ [key()]: item }) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding unread nested rest source',
      'return await Promise.reject(original).catch((...[{}]) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding plain rest source',
      'return await Promise.reject(original).catch((...[value]) => 0).catch(() => original);',
      false,
      false,
    ],
    [
      'binding known rest source',
      'return await Promise.resolve([{}]).then((...[[{}]]) => 0).catch(() => original);',
      false,
      false,
    ],
    [
      'binding default after failed pattern is skipped',
      'return await Promise.resolve(null).then(({}, value = risky()) => 0).catch(reason => reason);',
      false,
      false,
    ],
    [
      'binding null object pattern',
      'return await Promise.resolve(null).then(({ value }) => { const fallback = 0; return 0; }).catch(() => original);',
      true,
      true,
    ],
    [
      'binding null object body skipped',
      'return await Promise.resolve(null).then(({}) => original).catch(() => 0);',
      false,
      false,
    ],
    [
      'binding noniterable number',
      'return await Promise.resolve(1).then(([]) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding nested missing pattern',
      'return await Promise.resolve({}).then(({ child: { item } }) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding nested null body skipped',
      'return await Promise.resolve({ child: null }).then(({ child: {} }) => original).catch(() => 0);',
      false,
      false,
    ],
    [
      'binding fresh binding TypeError',
      'return await Promise.resolve(null).then(({}) => original).catch(reason => reason);',
      false,
      false,
    ],
    [
      'binding opaque selected default',
      'return await Promise.resolve().then((value = risky()) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding opaque unselected default',
      'return await Promise.resolve(0).then((value = risky()) => 0).catch(() => original);',
      false,
      false,
    ],
    [
      'binding nested selected default',
      'return await Promise.resolve({}).then(({ item = risky() }) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding nested supplied default',
      'return await Promise.resolve({ item: 1 }).then(({ item = risky() }) => 0).catch(() => original);',
      false,
      false,
    ],
    [
      'binding quiet literal pattern default',
      'return await Promise.resolve().then(({ item } = {}) => 0).catch(() => original);',
      false,
      false,
    ],
    [
      'binding quiet supplied pattern',
      'return await Promise.resolve([{}]).then(([{ item }]) => 0).catch(() => original);',
      false,
      false,
    ],
    [
      'binding missing finally parameter',
      'return await Promise.resolve(0).finally(({}) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding missing later parameter',
      'return await Promise.resolve(0).then((_item, {}) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding rejection handler pattern',
      'return await Promise.reject(null).catch(({}) => 0).catch(() => original);',
      true,
      true,
    ],
    [
      'binding preceding default can replace explicit rejection',
      'return await Promise.resolve().then((v = risky()) => Promise.reject(0)).catch(reason => reason);',
      true,
      true,
    ],
    [
      'catch reachable after an opaque expression statement',
      'return await Promise.resolve(0).then(value => { check(value); }).catch(() => original);',
      true,
      true,
    ],
    [
      'conditionally thrown capture',
      'return await Promise.resolve(0).then(() => { if (flag) throw original; }).catch(reason => reason);',
      true,
      true,
    ],
    [
      'conditionally thrown boxed capture',
      'return await Promise.resolve(0).then(() => { if (flag) throw { original }; }).catch(reason => reason);',
      false,
      true,
    ],
    [
      'conditionally thrown input',
      'return await Promise.resolve(original).then(value => { if (flag) throw value; }).catch(reason => reason);',
      true,
      true,
    ],
    [
      'conditionally thrown fresh object',
      'return await Promise.resolve(0).then(() => { if (flag) throw {}; }).catch(reason => reason);',
      false,
      false,
    ],
    [
      'handler reached after a conditional fresh throw',
      'return await Promise.resolve(0).then(() => { if (flag) throw {}; }).catch(() => original);',
      true,
      true,
    ],
    [
      'opaque expression statement can reject',
      'return await Promise.resolve(original).then(value => { check(value); }).catch(reason => reason);',
      true,
      true,
    ],
    [
      'conditional throw in finally',
      'return await Promise.resolve(0).finally(() => { if (flag) throw original; }).catch(reason => reason);',
      true,
      true,
    ],
    [
      'uninvoked nested throw',
      'return await Promise.resolve(0).then(() => { function later() { throw original; } }).catch(() => original);',
      false,
      false,
    ],
    [
      'empty handler stays fulfilled',
      'return await Promise.resolve(0).then(() => {}).catch(() => original);',
      false,
      false,
    ],
    [
      'literal return stays fulfilled',
      'return await Promise.resolve(0).then(() => { return 0; }).catch(() => original);',
      false,
      false,
    ],
    ['raw Promise identity', 'return Promise.resolve().then(() => original);', false, true],
    [
      'saved Promise awaited',
      'const task = Promise.resolve().then(() => original); return await task;',
      true,
      true,
    ],
    [
      'callback returns an adopted fulfillment',
      'return await Promise.resolve(0).then(() => Promise.resolve(original));',
      true,
      true,
    ],
    [
      'directly adopted rejection',
      'return await Promise.resolve(Promise.reject(0)).then(() => original, () => ({}));',
      false,
      false,
    ],
    [
      'thrown rejection from a fulfillment handler',
      'return await Promise.resolve(0).then(() => {throw original;}).catch(value => value);',
      true,
      true,
    ],
    [
      'caught fresh explicit rejection',
      'return await Promise.resolve(0).then(() => Promise.reject(0)).catch(reason => reason);',
      false,
      false,
    ],
    [
      'caught rejected cleanup',
      'return await Promise.resolve(0).finally(() => Promise.reject(original)).catch(reason => reason);',
      true,
      true,
    ],
    [
      'only the successful cleanup result is discarded',
      'return await Promise.resolve(0).finally(() => Promise.resolve(original));',
      false,
      false,
    ],
    [
      'a native promise stored before changing its then method',
      'const p = Promise.resolve(0); p.then = () => ({}); return await p.then(() => original);',
      false,
      false,
    ],
    [
      'defaulted missing settlement parameter',
      'return await Promise.resolve().then((value = original) => value);',
      true,
      true,
    ],
    [
      'defined settlement parameter',
      'return await Promise.resolve(1).then((value = original) => value);',
      false,
      false,
    ],
    [
      'awaiting a typed promise',
      'const task: Promise<number> = pending; return await task.then(() => original);',
      true,
      true,
    ],
    [
      'an async function produces the callback receiver',
      'async function load(){return 0} return await load().then(() => original);',
      true,
      true,
    ],
    [
      'a rejected boxed input remains shallowly fresh',
      'return await Promise.reject(original).catch(v=>{throw {v};}).catch(reason=>reason);',
      false,
      true,
    ],
    [
      'a rejected callback forwards its supplied reason',
      'return await Promise.reject(original).catch(v=>Promise.reject(v)).catch(value=>value);',
      true,
      true,
    ],
    [
      'awaited helper returning a typed continuation',
      'function read(task: Promise<number>){return task.then(() => original)} return await read(pending);',
      true,
      true,
    ],
    [
      'raw helper returning a continuation',
      'function read(){return Promise.resolve().then(() => original)} return read();',
      false,
      true,
    ],
    [
      'a helper returning a boxed fulfillment',
      'function read(){return Promise.resolve().then(() => ({ original }))} return await read();',
      false,
      true,
    ],
    [
      'a raw or awaited call of the same source helper',
      'function read(){return Promise.resolve().then(() => original)} return flag ? read() : await read();',
      true,
      true,
    ],
    [
      'awaited call across two source helpers',
      'function read(){return Promise.resolve().then(() => original)} function forward(){return read()} return await forward();',
      true,
      true,
    ],
    [
      'a saved continuation returned from a helper',
      'function read(){const task=Promise.resolve().then(()=>original); return task} return await read();',
      true,
      true,
    ],
    [
      'an awaited helper branches to a continuation',
      'function read(){return flag? Promise.resolve().then(()=>original) : 0} return await read();',
      true,
      true,
    ],
    [
      'a helper selects a continuation with nullish coalescing',
      'function read(task){return task ?? Promise.resolve().then(()=>original)} return await read(undefined);',
      true,
      true,
    ],
    [
      'a helper sequences a continuation as its result',
      'function read(){return (0, Promise.resolve().then(()=>original))} return await read();',
      true,
      true,
    ],
    [
      'a helper supplies a fresh captured value',
      'function read(value){return Promise.resolve().then(()=>value)} return await read({});',
      false,
      false,
    ],
    [
      'a helper supplies a captured outer value',
      'function read(value){return Promise.resolve().then(()=>value)} return await read(original);',
      true,
      true,
    ],
    [
      'a promise callback uses its own receiver',
      'return await Promise.resolve(original).then(function(){return this});',
      false,
      false,
    ],
    [
      'nested continuation returned by a fulfillment handler',
      'return await Promise.resolve().then(()=>Promise.resolve().then(()=>original));',
      true,
      true,
    ],
    [
      'nested continuation returned by a recovery handler',
      'return await Promise.reject(0).catch(()=>Promise.resolve().then(()=>original));',
      true,
      true,
    ],
    [
      'nested continuation returning an enclosing callback argument',
      'return await Promise.resolve(original).then(value=>Promise.resolve().then(()=>value));',
      true,
      true,
    ],
    [
      'nested continuation returning a fresh callback argument',
      'return await Promise.resolve({}).then(value=>Promise.resolve().then(()=>value));',
      false,
      false,
    ],
    [
      'named continuation returned by a callback',
      'const next=Promise.resolve().then(()=>original);return await Promise.resolve(0).then(()=>next);',
      true,
      true,
    ],
    [
      'local helper returning a continuation from the callback',
      'function read(){return Promise.resolve(0).then(()=>original)} return await Promise.resolve(0).then(()=>read());',
      true,
      true,
    ],
    [
      'raw promise after returning a nested continuation',
      'return Promise.resolve().then(()=>Promise.resolve().then(()=>original));',
      false,
      true,
    ],
    [
      'fresh shell from an adopted continuation',
      'return await Promise.resolve().then(()=>Promise.resolve().then(()=>({original})));',
      false,
      true,
    ],
    [
      'successful adopted finalizer leaves fulfillment intact',
      'return await Promise.resolve(0).finally(()=>Promise.resolve().then(()=>original));',
      false,
      false,
    ],
    [
      'caught promise reason ignored by its handler',
      'return await Promise.resolve(0).then(()=>{throw Promise.resolve().then(()=>original)}).catch(()=>({}));',
      false,
      false,
    ],
    [
      'caught promise reason becomes adopted when returned',
      'return await Promise.resolve(0).then(()=>{throw Promise.resolve().then(()=>original)}).catch(reason=>reason);',
      true,
      true,
    ],
    [
      'a fresh shell holding a raw promise reason',
      'return await Promise.resolve(0).then(()=>{throw Promise.resolve().then(()=>original)}).catch(reason=>({reason}));',
      false,
      true,
    ],
    [
      'native resolve returned directly from a handler',
      'return await Promise.resolve().then(()=>Promise.resolve(original));',
      true,
      true,
    ],
    [
      'native resolve returns a boxed value',
      'return await Promise.resolve().then(()=>Promise.resolve({original}));',
      false,
      true,
    ],
    [
      'native rejection carrying a promise is adopted on return',
      'return await Promise.reject(Promise.resolve().then(()=>original)).catch(reason=>reason);',
      true,
      true,
    ],
    [
      'native rejection carrying a promise stays raw in a record',
      'return await Promise.reject(Promise.resolve().then(()=>original)).catch(reason=>({reason}));',
      false,
      true,
    ],
    [
      'two alternative thrown promises adopted on recovery',
      'return await Promise.resolve().then(()=>{if(flag)throw Promise.resolve().then(()=>original); if(other)throw 0}).catch(reason=>reason);',
      true,
      true,
    ],
    [
      'promise callback discards the value of a rejected promise',
      'return await Promise.resolve().then(()=>Promise.reject(original)).catch(()=>undefined);',
      false,
      false,
    ],
    [
      'a skipped conditional throw leaves a fulfilled handler',
      'return await Promise.resolve().then(()=>{if(false)throw original}).catch(()=>original);',
      false,
      false,
    ],
    [
      'a caught throw handled within the callback',
      'return await Promise.resolve(0).then(()=>{try{throw original}catch{}}).catch(()=>original);',
      false,
      false,
    ],
    [
      'a throw after the handler returns',
      'return await Promise.resolve(0).then(()=>{return {};throw original}).catch(()=>original);',
      false,
      false,
    ],
    [
      'a record stores the raw rejected promise',
      'return await Promise.reject(Promise.resolve(0).then(()=>{throw original})).catch(reason=>({reason}));',
      false,
      true,
    ],
    [
      'an array stores the raw rejected promise',
      'return await Promise.reject(Promise.resolve(0).then(()=>{throw original})).catch(reason=>[reason]);',
      false,
      true,
    ],
    [
      'an unchanged alias of the returned rejection record',
      'return await Promise.reject(Promise.resolve(0).then(()=>{throw original})).catch(reason=>{const box={reason};return box;});',
      false,
      true,
    ],
    [
      'a recovery returns the promise itself or contains it',
      'return await Promise.reject(Promise.resolve(0).then(()=>{throw original})).catch(reason=>flag?reason:{reason});',
      false,
      true,
    ],
    [
      'returning an inner rejected promise cannot fulfill',
      'return await Promise.reject(Promise.resolve(0).then(()=>{throw original})).catch(reason=>reason);',
      false,
      false,
    ],
    [
      'a handler selects the captured field of the fulfilled record',
      'return await Promise.resolve({item:original}).then(value=>value.item);',
      true,
      true,
    ],
    [
      'a handler selects a different field of the fulfilled record',
      'return await Promise.resolve({item:{},other:original}).then(value=>value.item);',
      false,
      false,
    ],
    [
      'a handler selects a nested field',
      'return await Promise.resolve({item:{owned:original}}).then(value=>value.item.owned);',
      true,
      true,
    ],
    [
      'a handler extracts from the rejection reason',
      'return await Promise.reject({item:original}).catch(value=>value.item);',
      true,
      true,
    ],
    [
      'a handler destructures the selected member',
      'return await Promise.resolve({item:original}).then(({item})=>item);',
      true,
      true,
    ],
    [
      'a handler returns a nested shell as the selected member',
      'return await Promise.resolve({item:{original}}).then(value=>value.item);',
      false,
      true,
    ],
    [
      'a handler returns a local alias of the selected member',
      'return await Promise.resolve({item:original}).then(value=>{const kept=value.item; return kept});',
      true,
      true,
    ],
    [
      'a handler selects a computed array slot',
      'const index=1;return await Promise.resolve([{},original]).then(items=>items[index]);',
      true,
      true,
    ],
    [
      'a handler selects a different array slot',
      'return await Promise.resolve([{},original]).then(items=>items[0]);',
      false,
      false,
    ],
    [
      'a captured field survives a chain of returned records',
      'return await Promise.resolve({item:original}).then(value=>({kept:value.item})).then(box=>box.kept);',
      true,
      true,
    ],
    [
      'a shell can be selected by one of multiple returns',
      'return await Promise.resolve({item:original}).then(value=>{if(flag)return {};return value.item});',
      true,
      true,
    ],
    [
      'a dynamic member can read a captured field',
      'return await Promise.resolve({a:original,b:0}).then(value=>value[key]);',
      true,
      true,
    ],
    [
      'a handler selects one of two possible fulfilled fields',
      'return await Promise.resolve({one:{},two:original}).then(value=>flag?value.one:value.two);',
      true,
      true,
    ],
    [
      'a handler returns a fresh sibling from a returned box',
      'return await Promise.resolve(original).then(value=>({chosen:{},other:value})).then(box=>box.chosen);',
      false,
      false,
    ],
    [
      'returning a fresh callback input through nested boxes',
      'return await Promise.resolve({}).then(value=>({kept:value})).then(box=>box.kept);',
      false,
      false,
    ],
    [
      'returning a fresh member through nested callback boxes',
      'return await Promise.resolve({item:{},other:original}).then(value=>({kept:value.item})).then(box=>box.kept);',
      false,
      false,
    ],
    [
      'returning a selected field through two intermediate boxes',
      'return await Promise.resolve({item:original}).then(value=>({a:value.item})).then(box=>({b:box.a})).then(box=>box.b);',
      true,
      true,
    ],
    [
      'returning a selected fresh field or a primitive fallback',
      'return await Promise.resolve({item:{},other:original}).then(value=>flag?value.item:0);',
      false,
      false,
    ],
    [
      'separate returns can select a fresh member or a primitive',
      'return await Promise.resolve({item:{},other:original}).then(value=>{if(flag)return value.item;return 0});',
      false,
      false,
    ],
    [
      'reading an unrelated dynamic member of a fresh handler-local value',
      'return await Promise.resolve(original).then(value=>{const local=[{}]; return local[key]});',
      false,
      false,
    ],
    [
      'a record retaining only the passed rejection remains raw through an alias',
      'return await Promise.reject(Promise.resolve(0).then(()=>{throw original})).catch(reason=>{const stored=reason;return {stored}});',
      false,
      true,
    ],
    [
      'a selected member from alternate callback records',
      'return await Promise.resolve().then(()=>flag?{item:original}:{item:{}}).then(value=>value.item);',
      true,
      true,
    ],
    [
      'a fresh selected sibling from alternate callback records',
      'return await Promise.resolve().then(()=>flag?{item:{},other:original}:{item:0}).then(value=>value.item);',
      false,
      false,
    ],
    [
      'a member selected after multiple callback returns',
      'return await Promise.resolve().then(()=>{if(flag)return {item:{}};return {item:original}}).then(value=>value.item);',
      true,
      true,
    ],
    ['fulfilled capture', 'return await Promise.resolve().then(() => original);', true, true],
    ['rejected capture', 'return await Promise.reject(0).catch(() => original);', true, true],
    [
      'second handler capture',
      'return await Promise.reject(0).then(() => 0, () => original);',
      true,
      true,
    ],
    [
      'uncalled fulfillment handler',
      'return await Promise.reject(0).then(() => original, () => ({}));',
      false,
      false,
    ],
    [
      'uncalled rejection handler',
      'return await Promise.resolve(0).then(() => ({}), () => original);',
      false,
      false,
    ],
    [
      'known fulfilled catch',
      'return await Promise.resolve(0).catch(() => original);',
      false,
      false,
    ],
    [
      'done handler with a fresh shell',
      'return await Promise.resolve(0).then(() => ({ original }));',
      false,
      true,
    ],
    [
      'transparent fulfilled handler',
      'return await Promise.resolve(original).then(value => value);',
      true,
      true,
    ],
    [
      'unused fulfillment input',
      'return await Promise.resolve(original).then(() => ({}));',
      false,
      false,
    ],
    [
      'handled rejection reason',
      'return await Promise.reject(original).catch(reason => reason);',
      true,
      true,
    ],
    [
      'unused rejection reason',
      'return await Promise.reject(original).catch(() => ({}));',
      false,
      false,
    ],
    ['absent fulfillment handler', 'return await Promise.resolve(original).then();', true, true],
    [
      'noncallable fulfillment handler',
      'return await Promise.resolve(original).then(null);',
      true,
      true,
    ],
    [
      'absent rejection handler',
      'return await Promise.reject(original).then().catch(reason => reason);',
      true,
      true,
    ],
    [
      'cleanup return is ignored',
      'return await Promise.resolve(0).finally(() => original);',
      false,
      false,
    ],
    [
      'cleanup preserves fulfilled value',
      'return await Promise.resolve(original).finally(() => ({}));',
      true,
      true,
    ],
    [
      'cleanup preserves rejection reason',
      'return await Promise.reject(original).finally(() => ({})).catch(reason => reason);',
      true,
      true,
    ],
    [
      'named lexical capture',
      'function pick() { return original; } return await Promise.resolve(0).then(pick);',
      true,
      true,
    ],
    [
      'handler argument scope',
      'function pick(original) { return original; } return await Promise.resolve(0).then(pick);',
      false,
      false,
    ],
    [
      'forwarded captured answer',
      'return await Promise.resolve(0).then(() => original).then(value => value);',
      true,
      true,
    ],
    [
      'overwritten captured answer',
      'return await Promise.resolve(0).then(() => original).then(() => ({}));',
      false,
      false,
    ],
    [
      'shadowed global and method',
      'const Promise = { resolve() { return { then() { return {}; } }; } }; return await Promise.resolve().then(() => original);',
      false,
      false,
    ],
    [
      'own continuation',
      'const task = { then() { return {}; } }; return await task.then(() => original);',
      false,
      false,
    ],
    [
      'conditional fallthrough',
      'return await Promise.resolve(0).then(() => {if(flag)return null;}).then(({} = {}) => original);',
      true,
      true,
    ],
    [
      'conditional bare return',
      'return await Promise.resolve(0).then(() => {if(flag)return;return null;}).then(({} = {}) => original);',
      true,
      true,
    ],
    [
      'nested block fallthrough',
      'return await Promise.resolve(0).then(() => {if(flag){if(ready)return null;}}).then(({} = {}) => original);',
      true,
      true,
    ],
    [
      'switch bare return',
      'return await Promise.resolve(0).then(() => {switch(kind){case 1:return;default:return null;}}).then(({} = {}) => original);',
      true,
      true,
    ],
    [
      'finally returning undefined',
      'return await Promise.resolve(0).then(() => {try{return null;}finally{if(flag)return;}}).then(({} = {}) => original);',
      true,
      true,
    ],
    [
      'empty body',
      'return await Promise.resolve(0).then(() => {}).then(({} = {}) => original);',
      true,
      true,
    ],
    [
      'explicit always null',
      'return await Promise.resolve(0).then(() => {return null;}).then(({} = {}) => original);',
      false,
      false,
    ],
    [
      'unreachable bare return',
      'return await Promise.resolve(0).then(() => {return null;return;}).then(({} = {}) => original);',
      false,
      false,
    ],
    [
      'unreached branch without value',
      'return await Promise.resolve(0).then(() => {if(false)return;return null;}).then(({} = {}) => original);',
      false,
      false,
    ],
    [
      'finally always null',
      'return await Promise.resolve(0).then(() => {try{return;}finally{return null;}}).then(({} = {}) => original);',
      false,
      false,
    ],
    [
      'only null or throw',
      'return await Promise.resolve(0).then(() => {if(flag)throw 0;return null;}).then(({} = {}) => original);',
      false,
      false,
    ],
    [
      'conditional deep shell',
      'return await Promise.resolve(0).then(() => {if(flag)return null;}).then(({} = {}) => ({item:original}));',
      false,
      true,
    ],
    [
      'return value discarded by a bare finally',
      'return await Promise.resolve(0).then(() => {try{return original;}finally{return;}});',
      false,
      false,
    ],
    [
      'bare return before a captured value',
      'return await Promise.resolve(0).then(() => {return;return original;});',
      false,
      false,
    ],
    [
      'recovering handler falls through',
      'return await Promise.reject(0).catch(() => {if(flag)return null;}).then(({} = {}) => original);',
      true,
      true,
    ],
  ] as const)('traces %s', (_label, body, shallow, deep) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'continuation.ts',
      `async function outer(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual([shallow, deep]);
  });
});

describe('reducer entries spread from sparse arrays', () => {
  it.each([
    [
      'materialized second entry',
      'return [{ value: original }, ...[,]].reduce(acc => acc.value);',
      true,
      true,
    ],
    ['unspread hole', 'return [{ value: original }, ,].reduce(acc => acc.value);', false, true],
    [
      'materialized rightward entry',
      'return [...[,], { value: original }].reduceRight(acc => acc.value);',
      true,
      true,
    ],
    [
      'current argument default',
      'return [...[,]].reduce((_acc, item = original) => item, {});',
      true,
      true,
    ],
    [
      'materialized initial accumulator',
      'return [...[,], 0].reduce((acc = original) => acc);',
      true,
      true,
    ],
    [
      'nested array aliases',
      'const sparse = [,]; const values = [...sparse]; return values.reduce(() => original, {});',
      true,
      true,
    ],
    [
      'unspread holes in an alias',
      'const sparse = [,]; return Array.prototype.reduce.call(sparse, () => original, {});',
      false,
      false,
    ],
    ['one present unseeded entry', 'return [...[,]].reduce(() => original);', false, false],
    [
      'materialized item returned',
      'return [...[,]].reduce((_acc, item) => item, original);',
      false,
      false,
    ],
    [
      'nested spread with unspread outer holes',
      'return [, ...[...[,]], ,].reduce(() => original);',
      false,
      false,
    ],
  ] as const)('traces %s', (_label, body, shallow, deep) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'reducer.ts', `function outer(original) { ${body} }`);
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual([shallow, deep]);
  });
});

describe('return origins of array reducers', () => {
  it.each([
    [
      'item default forwards seed',
      'return [undefined].reduce((acc, item = acc) => item, original);',
      true,
      true,
    ],
    [
      'rightward item default forwards seed',
      'return [undefined].reduceRight((acc, item = acc) => item, original);',
      true,
      true,
    ],
    [
      'missing item after captured item',
      'return [original, undefined].reduce((acc, item = acc) => item, {});',
      true,
      true,
    ],
    [
      'defined last item supersedes seed',
      'return [undefined, {}].reduce((acc, item = acc) => item, original);',
      false,
      false,
    ],
    [
      'defined middle item supersedes seed',
      'return [{}, undefined].reduce((acc, item = acc) => item, original);',
      false,
      false,
    ],
    [
      'unselected item default',
      'return [{}].reduce((acc, item = acc) => item, original);',
      false,
      false,
    ],
    [
      'unresolved item may use seed',
      'return [input].reduce((acc, item = acc) => item, original);',
      true,
      true,
    ],
    [
      'omitted parameter forwards seed',
      'return [0].reduce((acc, _x, _i, _xs, other = acc) => other, original);',
      true,
      true,
    ],
    [
      'omitted parameter forwards current',
      'return [original].reduce((_a, current, _i, _xs, other = current) => other, {});',
      true,
      true,
    ],
    [
      'omitted parameter forwards index',
      'return [original].reduce((_a, _x, i, _xs, other = i) => other, {});',
      false,
      false,
    ],
    [
      'omitted parameter forwards receiver',
      'return [original].reduce((_a, _x, _i, xs, other = xs) => other, {});',
      false,
      true,
    ],
    [
      'default forwards another default',
      'return [undefined].reduce((acc, x = acc, _i, _xs, other = x) => other, original);',
      true,
      true,
    ],
    [
      'fresh default containing accumulator',
      'return [undefined].reduce((acc, x = { acc }) => x, original);',
      false,
      true,
    ],
    ['local array alias', 'const xs = [0]; return xs.reduce(() => ({}), {});', false, false],
    [
      'same local array with capture',
      'const xs = [0]; return xs.reduce(() => original, {});',
      true,
      true,
    ],
    [
      'stable accumulator default',
      'return [1, 2].reduce((acc = original) => acc, {});',
      false,
      false,
    ],
    [
      'missing accumulator default',
      'return [0].reduce((acc = original) => acc, undefined);',
      true,
      true,
    ],
    ['noncallable callback on empty array', 'return [].reduce(null, original);', false, false],
    ['noncallable callback on nonempty array', 'return [original].reduce({}, {});', false, false],
    [
      'retained middle element',
      'return [0, original, 0].reduce((acc, x) => { if (flag) return acc; return x; });',
      true,
      true,
    ],
    ['only the last current', 'return [original, 0].reduce((_acc, x) => x);', false, false],
    [
      'only the last rightward current',
      'return [0, original].reduceRight((_acc, x) => x);',
      false,
      false,
    ],
    ['receiver index', 'return [original].reduce((_a, _b, i) => i, original);', false, false],
    [
      'callback receiver array',
      'return [original].reduce((_a, _b, _i, xs) => xs, {});',
      false,
      true,
    ],
    ['unknown callback', 'return [0].reduce(supplied, {});', true, true],
    ['opaque applied arguments', 'return Array.prototype.reduce.apply([0], supplied);', true, true],
    [
      'aliased borrowed call',
      'const fold = Array.prototype.reduceRight; return fold.call([0], () => original, {});',
      true,
      true,
    ],
    ['extra argument', 'return [0].reduce(() => ({}), {}, original);', false, false],
    ['array with a hole and an actual', 'return [, original].reduce(() => ({}));', true, true],
    ['captured answer', 'return [0].reduce(() => original, {});', true, true],
    ['rightward captured answer', 'return [0].reduceRight(() => original, {});', true, true],
    [
      'named callback',
      'function pick() { return original; } return [0].reduce(pick, {});',
      true,
      true,
    ],
    ['fresh shell with a capture', 'return [0].reduce(() => ({ original }), {});', false, true],
    ['discarded seed', 'return [0].reduce(() => ({}), original);', false, false],
    ['uncalled callback', 'return [0].reduce(() => original);', false, false],
    ['empty receiver', 'return [].reduce(() => original, {});', false, false],
    ['holes alone', 'return Array.prototype.reduce.call([,,], () => original, {});', false, false],
    ['empty receiver with a seed', 'return [].reduce(() => ({}), original);', true, true],
    ['sole element', 'return [original].reduce(() => ({}));', true, true],
    ['forwarded seed', 'return [0].reduce(acc => acc, original);', true, true],
    ['forwarded current', 'return [original].reduce((_acc, item) => item, {});', true, true],
    [
      'fresh reducer parameters',
      'return [{}].reduce((acc, item) => flag ? acc : item, {});',
      false,
      false,
    ],
    [
      'present index default',
      'return [0].reduce((_a, _b, index = original) => index, {});',
      false,
      false,
    ],
    [
      'omitted argument default',
      'return [0].reduce((_a, _b, _i, _xs, x = original) => x, {});',
      true,
      true,
    ],
    ['supplied item default', 'return [0].reduce((_a, x = original) => x, {});', false, false],
    ['missing item default', 'return [undefined].reduce((_a, x = original) => x, {});', true, true],
    [
      'borrowed callback',
      'return Array.prototype.reduce.call([0], () => original, {});',
      true,
      true,
    ],
    [
      'applied callback',
      'return Reflect.apply(Array.prototype.reduceRight, [0], [() => original, {}]);',
      true,
      true,
    ],
    ['own method', 'return { reduce() { return {}; } }.reduce(() => original, {});', false, false],
    [
      'written arguments',
      'const args = [() => original, {}]; return [0].reduce(...args);',
      true,
      true,
    ],
    [
      'nested call capture',
      'function pick() { return original; } return [0].reduce(() => pick(), {});',
      true,
      true,
    ],
  ] as const)('traces %s', (_label, body, shallow, deep) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'reducer.ts', `function outer(original) { ${body} }`);
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual([shallow, deep]);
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
      'overwritten entry of a replacement array',
      'const xs = [original]; xs[0] = {}; return [0].flatMap((_v, _i, source) => { source = xs; return source; })[0];',
      false,
    ],
    [
      'caller data written into a replacement array',
      'const xs = [{}]; xs[0] = original; return [0].flatMap((_v, _i, source) => { source = xs; return source; })[0];',
      true,
    ],
    [
      'conditional replacement entry',
      'const xs = [original]; if (flag) xs[0] = {}; return [0].flatMap((_v, _i, source) => { source = xs; return source; })[0];',
      true,
    ],
    [
      'separate slot of a replacement array',
      'const xs = [original, {}]; xs[1] = {}; return [0].flatMap((_v, _i, source) => { source = xs; return source; })[1];',
      false,
    ],
    [
      'caller data written inside an unread mapper',
      'return [0].flatMap((_v, _i, source) => { const xs = [{}]; xs[0] = original; source = xs; return source; })[0];',
      true,
    ],
    [
      'replacement changed after its values were copied',
      'const xs = [original]; const result = [0].flatMap((_v, _i, source) => { source = xs; return source; })[0]; xs[0] = {}; return result;',
      true,
    ],
    [
      'appended replacement entry',
      'const xs = [{}]; xs.push(original); return [0].flatMap((_v, _i, source) => { source = xs; return source; })[1];',
      true,
    ],
    [
      'unmodified replacement array',
      'const xs = [original, {}]; return [0].flatMap((_v, _i, source) => { source = xs; return source; })[1];',
      false,
    ],
    [
      'out-of-bounds slot after empty receiver spread',
      'return [...[], original].flatMap((_v, _i, source) => source)[1];',
      false,
    ],
    [
      'repeated finite receiver spread',
      'const tail = [{}, original]; return [...tail].flatMap((_v, _i, source) => source)[3];',
      true,
    ],
    [
      'unrelated repeated receiver slot',
      'const tail = [{}, original]; return [...tail].flatMap((_v, _i, source) => source)[2];',
      false,
    ],
    [
      'materialized hole in the returned spread',
      'return [...[, original]].flatMap((_v, _i, source) => source)[2];',
      false,
    ],
    [
      'present entry after a materialized hole',
      'return [...[, original]].flatMap((_v, _i, source) => source)[3];',
      true,
    ],
    [
      'finite spread in a returned replacement',
      'const xs = [...[{}, original]]; return [0].flatMap((_v, _i, source) => { source = xs; return source; })[2];',
      false,
    ],
    [
      'changed entries spread into a returned replacement',
      'const entries = [{}]; entries[0] = original; const xs = [...entries]; return [0].flatMap((_v, _i, source) => { source = xs; return source; })[0];',
      true,
    ],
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

describe('invoking a callable returned by a source factory', () => {
  it.each([
    [
      'nested returned alias',
      'function build(v) { return () => v; } function make(v) { const other = build(v); return flag ? () => ({}) : other; } return make(original)();',
      [true, true],
    ],
    [
      'nested bound receiver',
      'function build() { return () => this; } function make(v) { return flag ? () => ({}) : build.bind(v)(); } return make(original)();',
      [true, true],
    ],
    [
      'nested factory returning another factory',
      'function inner(v) { return () => v; } function build(v) { return inner(v); } function make(v) { return flag ? () => ({}) : build(v); } return make(original)();',
      [true, true],
    ],
    [
      'fully opaque callable created from an input',
      'function make(v) { return external(v); } return make(original)();',
      [true, true],
    ],
    [
      'fresh input used to create a fully opaque callable',
      'function make(v) { return external(v); } return make({})();',
      [false, false],
    ],
    [
      'an unread method can retain its creation receiver',
      'function make(v) { return flag ? () => ({}) : v.make(); } return make(original)();',
      [true, true],
    ],
    [
      'a returned factory branch captures its creation input',
      'function build(value) { return () => value; } function make(value) { return flag ? () => ({}) : build(value); } return make(original)();',
      [true, true],
    ],
    [
      'a fresh capture in both returned branches',
      'function build(value) { return () => value; } function make(value) { return flag ? () => ({}) : build(value); } return make({})();',
      [false, false],
    ],
    [
      'a nested factory ignores its captured input',
      'function build(value) { return () => ({}); } function make(value) { return flag ? () => ({}) : build(value); } return make(original)();',
      [false, false],
    ],
    [
      'a nested factory reads an enclosing value directly',
      'function build() { return () => original; } function make(value) { return flag ? () => ({}) : build(); } return make()();',
      [true, true],
    ],
    [
      'a nested factory input only inside a fresh shell',
      'function build(value) { return () => [value]; } function make(value) { return flag ? () => ({}) : build(value); } return make(original)();',
      [false, true],
    ],
    [
      'a nested factory branch returns its later invocation argument',
      'function build() { return value => value; } function make(value) { return flag ? () => ({}) : build(); } return make()(original);',
      [true, true],
    ],
    [
      'the alternate factory is never selected',
      'function build(value) { return () => value; } function make(value) { return true ? () => ({}) : build(value); } return make(original)();',
      [false, false],
    ],
    [
      'an opaque factory can hold its creation input',
      'function build(value) { return () => value; } function make(value) { return flag ? () => ({}) : external(value); } return make(original)();',
      [true, true],
    ],
    [
      'an opaque factory has only fresh inputs',
      'function build(value) { return () => value; } function make(value) { return flag ? () => ({}) : external(value); } return make({})();',
      [false, false],
    ],
    [
      'an opaque factory can use its invocation input',
      'function build() { return () => ({}); } function make(value) { return flag ? () => ({}) : external(); } return make()(original);',
      [true, true],
    ],
    [
      'a result from another factory with no direct closure alternative',
      'function build(value) { return () => value; } function make(value) { return build(value); } return make(original)();',
      [true, true],
    ],
    [
      'enclosing input',
      'function make() { return () => original; } const read = make(); return read();',
      [true, true],
    ],
    [
      'unused factory result',
      'function make() { return () => original; } return make();',
      [false, false],
    ],
    [
      'fresh answer',
      'function make() { return () => ({}); } return make()(original);',
      [false, false],
    ],
    [
      'deep captured value',
      'function make() { return () => ({ data: original }); } return make()();',
      [false, true],
    ],
    [
      'factory input',
      'function make(value) { return () => value; } return make(original)();',
      [true, true],
    ],
    [
      'fresh factory input',
      'function make(value) { return () => value; } return make({})();',
      [false, false],
    ],
    [
      'only the selected creation',
      'function make(value) { return () => value; } const a = make(original); const b = make({}); return b();',
      [false, false],
    ],
    [
      'named closure',
      'function make() { function read() { return original; } return read; } return make()();',
      [true, true],
    ],
    [
      'invocation input',
      'function make() { return (value) => value; } return make()(original);',
      [true, true],
    ],
    [
      'independent invocation input',
      'function make() { return (value) => value; } return make()({});',
      [false, false],
    ],
    [
      'second invocation input',
      'function make() { return (_first, value) => value; } return make()(original, {});',
      [false, false],
    ],
    [
      'closure default',
      'function make(value) { return (arg = value) => arg; } return make(original)();',
      [true, true],
    ],
    [
      'supplied closure default',
      'function make(value) { return (arg = value) => arg; } return make(original)({});',
      [false, false],
    ],
    [
      'destructured factory input',
      'function make({ v }) { return () => v; } return make({ v: original })();',
      [true, true],
    ],
    [
      'fresh destructured factory input',
      'function make({ v }) { return () => v; } return make({ v: {}, other: original })();',
      [false, false],
    ],
    [
      'two returned functions',
      'function make(flag) { if (flag) return () => original; return () => ({}); } return make(flag)();',
      [true, true],
    ],
    [
      'uncalled inner closure',
      'function make() { return () => () => original; } return make()();',
      [false, false],
    ],
    [
      'borrowed creation',
      'function make(value) { return () => value; } return make.call(null, original)();',
      [true, true],
    ],
    [
      'alias of a returned function',
      'function make() { return () => original; } const a = make(); const b = a; return b();',
      [true, true],
    ],
    [
      'explicit invocation receiver',
      'function make() { return function() { return this; }; } const read = make(); return read.call(original);',
      [true, true],
    ],
    [
      'fresh invocation receiver',
      'function make() { return function() { return this; }; } const read = make(); return Reflect.apply(read, {}, [original]);',
      [false, false],
    ],
    [
      'direct invocation receiver',
      'function make() { return function() { return this; }; } return make()();',
      [false, false],
    ],
    [
      'captured receiver',
      'function make() { return () => this; } return make.call(original)();',
      [true, true],
    ],
    [
      'fresh captured receiver',
      'function make() { return () => this; } return make.call({}).call(original);',
      [false, false],
    ],
    [
      'bound factory receiver',
      'function make() { return () => this; } return make.bind(original)()();',
      [true, true],
    ],
    [
      'contents of a rest array captured by a closure',
      'function make(...values) { return () => values; } return make(original)();',
      [false, true],
    ],
    [
      'bound rest array captured by a closure',
      'function make(...values) { return () => values; } const run = make.bind(null, {}, original); return run()();',
      [false, true],
    ],
    [
      'fixed parameter excluded from the captured rest',
      'function make(first, ...values) { return () => values; } return make(original, {})();',
      [false, false],
    ],
    [
      'captured rest receiving a spread after the first parameter',
      'function make(first, ...values) { return () => values; } return make(...[{}, original])();',
      [false, true],
    ],
    [
      'unread spread can fill a fixed parameter and the captured rest',
      'function make(first, ...values) { return () => values; } return make(...original)();',
      [false, true],
    ],
    [
      'caller input can follow fixed parameters after an unknown spread',
      'function make(first, second, ...values) { return () => values; } return make(...unknown, original)();',
      [false, true],
    ],
    [
      'earlier fixed argument excluded before an unknown spread',
      'function make(first, ...values) { return () => values; } return make(original, ...unknown)();',
      [false, false],
    ],
    [
      'finite spread consumed entirely before an unknown rest tail',
      'function make(first, ...values) { return () => values; } return make(...[original], ...unknown)();',
      [false, false],
    ],
    [
      'same spread reused beyond an unknown rest tail',
      'function make(first, ...values) { return () => values; } const xs = [original]; return make(...xs, ...unknown, ...xs)();',
      [false, true],
    ],
    [
      'unread bind receiver leaves possible captured rest contents',
      'function make(first, ...values) { return () => values; } return make.bind(...unknown, original)()();',
      [false, true],
    ],
    [
      'empty captured rest after binding the first parameter',
      'function make(first, ...values) { return () => values; } return make.bind(null, original)()();',
      [false, false],
    ],
    [
      'rest holding an input inside a fresh shell',
      'function make(...values) { return () => values; } return make({ item: original })();',
      [false, true],
    ],
    [
      'second bound argument in a factory rest pattern',
      'function make(...[, value]) { return () => value; } const run = make.bind(null, {}, original); return run()();',
      [true, true],
    ],
    [
      'neighbor skipped by a factory rest pattern',
      'function make(...[, value]) { return () => value; } const run = make.bind(null, original, {}); return run()();',
      [false, false],
    ],
    [
      'earlier rest positions across repeated binds',
      'function make(...[, second]) { return () => second; } return make.bind(null, {}, original).bind(null, {})()();',
      [true, true],
    ],
    [
      'later rest position across repeated binds',
      'function make(...[,, third]) { return () => third; } return make.bind(null, {}, {}).bind(null, original)()();',
      [true, true],
    ],
    [
      'captured rest before invocation arguments',
      'function make(...[, second]) { return () => second; } return make.bind(null, {}, {}).call(null, original)();',
      [false, false],
    ],
    [
      'bound rest after an ordinary parameter',
      'function make(first, ...[, value]) { return () => value; } return make.bind(null, {}, {}, original)()();',
      [true, true],
    ],
    [
      'nested factory captures its own bound rest',
      'function inner(...[, value]) { return () => value; } function outer(arg) { return inner.bind(null, {}, arg)(); } return outer(original)();',
      [true, true],
    ],
    [
      'known bound spread fills a rest default',
      'function make(...[, value = original]) { return () => value; } return make.bind(...[null, {}, {}])()();',
      [false, false],
    ],
    [
      'missing rest position selects its default',
      'function make(...[, value = original]) { return () => value; } return make.bind(null, {})()();',
      [true, true],
    ],
    [
      'caller input after an unknown bound rest spread',
      'function make(...[, value]) { return () => value; } return make.bind(null, {}, ...unknown, original)()();',
      [true, true],
    ],
    [
      'rest selection after an unread bind receiver',
      'function make(...[, value]) { return () => value; } return make.bind(...unknown, original)()();',
      [true, true],
    ],
    [
      'bound receiver used through an immutable alias',
      'function make() { return () => this; } const run = make.bind(original); const again = run; return again()();',
      [true, true],
    ],
    [
      'receiver of a bound factory invoked with call',
      'function make() { return () => this; } const run = make.bind(original); return run.call({})();',
      [true, true],
    ],
    [
      'receiver of a bound factory invoked with apply',
      'function make() { return () => this; } const run = make.bind(original); return Reflect.apply(run, {}, [])();',
      [true, true],
    ],
    [
      'fresh bound receiver ignores the apply receiver',
      'function make() { return () => this; } const run = make.bind({}); return run.apply(original, [])();',
      [false, false],
    ],
    [
      'first receiver of a rebound factory',
      'function make() { return () => this; } return make.bind(original).bind({})()();',
      [true, true],
    ],
    [
      'later receiver ignored when rebinding a factory',
      'function make() { return () => this; } return make.bind({}).bind(original)()();',
      [false, false],
    ],
    [
      'first captured argument across repeated binds',
      'function make(first, second) { return () => first; } return make.bind(null, original).bind(null, {})()();',
      [true, true],
    ],
    [
      'suffix captured argument across repeated binds',
      'function make(first, second) { return () => second; } return make.bind(null, original).bind(null, {})()();',
      [false, false],
    ],
    [
      'bound receiver retained by an arrow invoked on a different object',
      'function make() { return () => this; } return make.bind(original)().call({});',
      [true, true],
    ],
    [
      'later call receiver ignored by a returned arrow',
      'function make() { return () => this; } return make.bind({})().call(original);',
      [false, false],
    ],
    [
      'bound receiver ignored by a regular returned function',
      'function make() { return function() { return this; }; } return make.bind(original)().call({});',
      [false, false],
    ],
    [
      'later receiver of a regular returned function',
      'function make() { return function() { return this; }; } return make.bind({})().call(original);',
      [true, true],
    ],
    [
      'bound receiver holding the input in a field',
      'function make() { return () => this; } return make.bind({ item: original })()();',
      [false, true],
    ],
    [
      'bound arguments remain distinct from this',
      'function make(value) { return () => this; } return make.bind({}, original)()();',
      [false, false],
    ],
    [
      'receiver in a spread bound prefix',
      'function make() { return () => this; } return make.bind(...[original, {}])()();',
      [true, true],
    ],
    [
      'possible receiver following an unknown spread',
      'function make() { return () => this; } return make.bind(...others, original)()();',
      [true, true],
    ],
    [
      'replacement factory bind',
      'function make() { return () => this; } make.bind = () => () => () => ({}); return make.bind(original)()();',
      [false, false],
    ],
    [
      'applied returned closure',
      'function make() { return (first, second) => second; } const read = make(); return read.apply(null, [{}, original]);',
      [true, true],
    ],
    [
      'applied captured closure',
      'function make() { return () => original; } const read = make(); return Reflect.apply(read, null, []);',
      [true, true],
    ],
    [
      'a replacement call method',
      'function make() { return () => original; } const read = make(); read.call = () => ({}); return read.call(null);',
      [false, false],
    ],
    [
      'closure returned by another closure',
      'function make(value) { return () => () => value; } return make(original)()();',
      [true, true],
    ],
    [
      'fresh closure returned by another closure',
      'function make(value) { return () => () => value; } return make({})()();',
      [false, false],
    ],
    [
      'object receiver containing an input',
      'function make() { return function() { return this; }; } return make().call({ data: original });',
      [false, true],
    ],
    [
      'generator result',
      'function make() { return function*() { yield original; }; } return make()();',
      [false, true],
    ],
    [
      'promise result',
      'function make() { return async () => original; } return make()();',
      [false, true],
    ],
    [
      'statically unreachable return',
      'function make() { return () => { if (false) return original; return {}; }; } return make()();',
      [false, false],
    ],
    [
      'unknown applied arguments',
      'function make() { return value => value; } return Reflect.apply(make(), null, original);',
      [true, true],
    ],
    [
      'unused unknown applied arguments',
      'function make() { return () => ({}); } return Reflect.apply(make(), null, original);',
      [false, false],
    ],
    [
      'the factory closure in an object member',
      'function make() { return () => original; } const holder = { read: make() }; return holder.read();',
      [true, true],
    ],
    [
      'the factory closure in a nested object member',
      'function make(value) { return () => value; } const holder = { inner: { read: make(original) } }; return holder.inner.read();',
      [true, true],
    ],
    [
      'the factory closure at a constant element key',
      "function make(value) { return () => value; } const key = 'read'; const holder = { read: make(original) }; return holder[key]();",
      [true, true],
    ],
    [
      'a member closure reading its invocation receiver',
      'function make() { return function() { return this; }; } const holder = { read: make(), data: original }; return holder.read();',
      [false, true],
    ],
    [
      'an explicit receiver supplied to a member closure',
      'function make() { return function() { return this; }; } const holder = { read: make() }; return holder.read.call(original);',
      [true, true],
    ],
    [
      'a fresh explicit receiver replacing the member receiver',
      'function make() { return function() { return this; }; } const holder = { read: make(), data: original }; return holder.read.call({});',
      [false, false],
    ],
    [
      'a member closure with a boxed capture',
      'function make(value) { return () => ({ value }); } const holder = { read: make(original) }; return holder.read();',
      [false, true],
    ],
    [
      'a fresh member closure that ignores a captured input',
      'function make(unused) { return () => ({}); } const holder = { read: make(original), data: original }; return holder.read();',
      [false, false],
    ],
    [
      'a conditionally replaced member closure',
      'function make(value) { return () => value; } const holder = { read: make({}) }; if (flag) holder.read = make(original); return holder.read();',
      [true, true],
    ],
    [
      'a member closure overwritten with a fresh capture',
      'function make(value) { return () => value; } const holder = { read: make(original) }; holder.read = make({}); return holder.read();',
      [false, false],
    ],
    [
      'a member closure saved before its property is overwritten',
      'function make(value) { return () => value; } const holder = { read: make(original) }; const saved = holder.read; holder.read = make({}); return saved();',
      [true, true],
    ],
    [
      'a member closure saved before a new property capture',
      'function make(value) { return () => value; } const holder = { read: make({}) }; const saved = holder.read; holder.read = make(original); return saved();',
      [false, false],
    ],
    [
      'a known capturing closure beside an opaque holder',
      'function make(value) { return () => value; } const holder = flag ? { read: make(original) } : external({}); return holder.read();',
      [true, true],
    ],
    [
      'an opaque holder supplied with an input beside a fresh member closure',
      'function make(value) { return () => value; } const holder = flag ? { read: make({}) } : external(original); return holder.read();',
      [true, true],
    ],
    [
      'a fresh member closure beside an opaque holder supplied with a fresh value',
      'function make(value) { return () => value; } const holder = flag ? { read: make({}) } : external({}); return holder.read();',
      [false, false],
    ],
    [
      'a detached member closure omits its former invocation receiver',
      'function make() { return function() { return this; }; } const holder = { read: make(), data: original }; const saved = holder.read; return saved();',
      [false, false],
    ],
    [
      'a destructured fresh closure saved before a capturing member overwrite',
      'function make(value) { return () => value; } const holder = { read: make({}) }; const { read } = holder; holder.read = make(original); return read();',
      [false, false],
    ],
    [
      'a destructured capture saved before a fresh member overwrite',
      'function make(value) { return () => value; } const holder = { read: make(original) }; const { read } = holder; holder.read = make({}); return read();',
      [true, true],
    ],
    [
      'a member changed before the destructured closure is saved',
      'function make(value) { return () => value; } const holder = { read: make({}) }; holder.read = make(original); const { read } = holder; holder.read = make({}); return read();',
      [true, true],
    ],
    [
      'an alias of a destructured closure',
      'function make(value) { return () => value; } const holder = { read: make(original) }; const { read } = holder; const saved = read; holder.read = make({}); return saved();',
      [true, true],
    ],
    [
      'a nested destructured closure with a renamed binding',
      'function make(value) { return () => value; } const holder = { inner: { pick: make({}) } }; const { inner: { pick: read } } = holder; holder.inner.pick = make(original); return read();',
      [false, false],
    ],
    [
      'a callback saved by destructuring assignment',
      'function make(value) { return () => value; } const holder = { read: make(original) }; let read; ({ read } = holder); holder.read = make({}); return read();',
      [true, true],
    ],
    [
      'a fresh callback saved by destructuring assignment',
      'function make(value) { return () => value; } const holder = { read: make({}) }; let read; ({ read } = holder); holder.read = make(original); return read();',
      [false, false],
    ],
    [
      'two possible extraction times of one member',
      'function make(value) { return () => value; } const holder = { read: make(original) }; let { read } = holder; holder.read = make({}); if (flag) ({ read } = holder); return read();',
      [true, true],
    ],
    [
      'the callback replacing a destructured binding',
      'function make(value) { return () => value; } const holder = { read: make(original) }; let { read } = holder; read = make({}); return read();',
      [false, false],
    ],
    [
      'a second unconditional destructuring assignment replaces the first snapshot',
      'function make(value) { return () => value; } const holder = { read: make(original) }; let { read } = holder; holder.read = make({}); ({ read } = holder); return read();',
      [false, false],
    ],
    [
      'a different callback in the same destructuring declaration',
      'function make(value) { return () => value; } const holder = { read: make(original), other: make({}) }; let { read, other } = holder; other = make({}); return read();',
      [true, true],
    ],
    [
      'an alias saved after a destructured callback is rebound',
      'function make(value) { return () => value; } const holder = { read: make(original) }; let { read } = holder; read = make({}); const saved = read; read = make(original); return saved();',
      [false, false],
    ],
    [
      'a destructured closure invoked with an explicit argument',
      'function makeReader(value) { return argument => argument; } const { read } = { read: makeReader({}) }; return read(original);',
      [true, true],
    ],
    [
      'mutable binding holding the result',
      'function make() { return () => original; } let read = make(); return read();',
      [true, true],
    ],
    [
      'conditional assignment from a capturing factory',
      'function make() { return () => original; } let read = () => ({}); if (flag) read = make(); return read();',
      [true, true],
    ],
    [
      'saved factory closure retained across a conditional replacement',
      'function make(value) { return () => value; } let read = make(original); if (flag) read = () => ({}); return read();',
      [true, true],
    ],
    [
      'separate creation frames of the same saved closure',
      'function make(value) { return () => value; } let read = make({}); if (flag) read = make(original); return read();',
      [true, true],
    ],
    [
      'different saved closures can hold an input only in a fresh shell',
      'function boxed(value) { return () => ({ value }); } function fresh() { return () => ({}); } let read = fresh(); if (flag) read = boxed(original); return read();',
      [false, true],
    ],
    [
      'direct closure beside a conditionally saved fresh factory result',
      'function make() { return () => ({}); } let read = () => original; if (flag) read = make(); return read();',
      [true, true],
    ],
    [
      'fresh answers of all saved callable alternatives',
      'function make(unused) { return () => ({}); } let read = () => ({}); if (flag) read = make(original); return read();',
      [false, false],
    ],
    [
      'final unconditional overwrite clears earlier captures',
      'function make(value) { return () => value; } let read = make(original); if (flag) read = make(original); read = make({}); return read();',
      [false, false],
    ],
    [
      'final unconditional overwrite installs a new capture',
      'function make(value) { return () => value; } let read = () => ({}); if (flag) read = make({}); read = make(original); return read();',
      [true, true],
    ],
    [
      'unreachable replacement of a saved callable',
      'function make() { return () => original; } let read = () => ({}); if (false) read = make(); return read();',
      [false, false],
    ],
    [
      'snapshot of capturing alternatives before a later overwrite',
      'function make(value) { return () => value; } let read = () => ({}); if (flag) read = make(original); const saved = read; read = make({}); return saved();',
      [true, true],
    ],
    [
      'earlier snapshot unaffected by a later capturing assignment',
      'function make(value) { return () => value; } let read = make({}); const saved = read; if (flag) read = make(original); return saved();',
      [false, false],
    ],
    [
      'conditional initializer selecting a saved factory result',
      'function make(value) { return () => value; } let read = flag ? make(original) : () => ({}); return read();',
      [true, true],
    ],
    [
      'a shared callback changed after copying its group',
      'function make(v) { return () => v; } const src={ group:{ read:make({}) } }; const copied={...src}; src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a capturing shared callback replaced after copying its group',
      'function make(v) { return () => v; } const src={ group:{ read:make(original) } }; const copied={...src}; src.group.read=make({}); return copied.group.read();',
      [false, false],
    ],
    [
      'a capturing callback in the replacement group of the spread source',
      'function make(v) { return () => v; } const src={ group:{ read:make({}) } }; const copied={...src}; src.group={read:make(original)}; return copied.group.read();',
      [false, false],
    ],
    [
      'a fresh callback in the replacement group of the spread source',
      'function make(v) { return () => v; } const src={ group:{ read:make(original) } }; const copied={...src}; src.group={read:make({})}; return copied.group.read();',
      [true, true],
    ],
    [
      'a callback replaced on a detached spread-source group',
      'function make(v) { return () => v; } const src={ group:{read:make({})} }; const copied={...src}; src.group={read:make({})}; src.group.read=make(original); return copied.group.read();',
      [false, false],
    ],
    [
      'a shared callback changed before a later source-group replacement',
      'function make(v) { return () => v; } const src={ group:{read:make({})} }; const copied={...src}; src.group.read=make(original); src.group={read:make({})}; return copied.group.read();',
      [true, true],
    ],
    [
      'a nested callback saved from a spread before replacement',
      'function make(v) { return () => v; } const src={group:{read:make(original)}}; const copied={...src}; const read=copied.group.read; src.group.read=make({}); return read();',
      [true, true],
    ],
    [
      'a nested callback saved from a spread after replacement',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; src.group.read=make(original); const {read}=copied.group; src.group.read=make({}); return read();',
      [true, true],
    ],
    [
      'a capturing shared callback under a second nested path',
      'function make(v) { return () => v; } const src={group:{nested:{read:make({})}}}; const copied={...src}; src.group.nested.read=make(original); return copied.group.nested.read();',
      [true, true],
    ],
    [
      'a conditionally changed nested callback under a copied member',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; if(flag)src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a copied callback sourced from a named group',
      'function make(v) { return () => v; } const group={read:make({})}; const src={group}; const copied={...src}; group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a spread of a cast source with a replaced field',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...(src as typeof src)}; src.group={read:make(original)}; return copied.group.read();',
      [false, false],
    ],
    [
      'a shared callback after a possible source replacement',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; if (flag) src.group={read:make({})}; src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a copied callback preserved on a possible source replacement',
      'function make(v) { return () => v; } const src={group:{read:make(original)}}; const copied={...src}; if (flag)src.group={read:make({})}; src.group.read=make({}); return copied.group.read();',
      [true, true],
    ],
    [
      'a shallow assigned copy after its source group is replaced',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied=Object.assign({},src); src.group={read:make(original)}; return copied.group.read();',
      [false, false],
    ],
    [
      'a shallow assigned copy reading a shared callback',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied=Object.assign({},src); src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback written after native assign detaches the source group',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; Object.assign(src,{group:{read:make({})}}); src.group.read=make(original); return copied.group.read();',
      [false, false],
    ],
    [
      'a capturing callback restored by an ordered assign source',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; const old=src.group; Object.assign(src,{group:{read:make({})}},{group:old}); src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback under the last fresh native assign source',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; const old=src.group; Object.assign(src,{group:old},{group:{read:make({})}}); src.group.read=make(original); return copied.group.read();',
      [false, false],
    ],
    [
      'a shared callback reattached after a native assign',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; const old=src.group; Object.assign(src,{group:{read:make({})}}); src.group=old; src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a shared callback reattached after a plain assignment',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; const old=src.group; src.group={read:make({})}; src.group=old; src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback on a group that native assign may detach',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; if(flag)Object.assign(src,{group:{read:make({})}}); src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback after a native write reopened by an external source',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; Object.assign(src,{group:{read:make({})}}, external); src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback after a definite data property replacement',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; Object.defineProperty(src,"group",{value:{read:make({})}}); src.group.read=make(original); return copied.group.read();',
      [false, false],
    ],
    [
      'a shared callback installed in an assign argument',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; Object.assign(src,{group:{read:(src.group.read=make(original),make({}))}}); return copied.group.read();',
      [true, true],
    ],
    [
      'a shared callback cleared in an assign argument',
      'function make(v) { return () => v; } const src={group:{read:make(original)}}; const copied={...src}; Object.assign(src,{group:{read:(src.group.read=make({}),make(original))}}); return copied.group.read();',
      [false, false],
    ],
    [
      'a shared callback installed in the last assign argument',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; Object.assign(src,{group:{read:make({})}},(src.group.read=make(original),{})); return copied.group.read();',
      [true, true],
    ],
    [
      'a shared callback installed in a property descriptor argument',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; Object.defineProperty(src,"group",{value:{read:(src.group.read=make(original),make({}))}}); return copied.group.read();',
      [true, true],
    ],
    [
      'a shared callback installed in a replacement initializer',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; src.group={read:(src.group.read=make(original),make({}))}; return copied.group.read();',
      [true, true],
    ],
    [
      'the assignment receiver selected before its right operand',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; src.group.read=make((src.group={read:make({})},original)); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback chosen after replacing the source of its assignment receiver',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; src.group.read=(src.group={read:make({})}, make(original)); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback left intact when an assign argument can skip the nested write',
      'function make(v) { return () => v; } const src={group:{read:make(original)}}; const copied={...src}; Object.assign(src,{group:{read:(flag && (src.group.read=make({})),make({}))}}); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback left intact when an optional call can skip its argument write',
      'function make(v) { return () => v; } const src={group:{read:make(original)}}; const copied={...src}; sink?.record(src.group.read=make({})); return copied.group.read();',
      [true, true],
    ],
    [
      'a detached group during a later assign argument',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; src.group={read:make({})}; Object.assign(src,{group:{read:(src.group.read=make(original),make({}))}}); return copied.group.read();',
      [false, false],
    ],
    [
      'a shared callback installed by a nested native call',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; Object.assign(src,{group:{read:(Object.assign(src.group,{read:make(original)}),make({}))}}); return copied.group.read();',
      [true, true],
    ],
    [
      'a saved callback before a native source group replacement',
      'function make(v) { return () => v; } const src={group:{read:make({})}}; const copied={...src}; src.group.read=make(original); Object.assign(src,{group:{read:make({})}}); return copied.group.read();',
      [true, true],
    ],
    [
      'a callback on the original group of a setter-backed holder',
      'function make(v) { return () => v; } const old={read:make({})}; const src={get group(){return old},set group(value){}}; const copied={...src}; Object.assign(src,{group:{read:make({})}}); src.group.read=make(original); return copied.group.read();',
      [true, true],
    ],
    [
      'a concise method beside a factory closure',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : { read() { return original; } }; return holder.read();',
      [true, true],
    ],
    [
      'a fresh concise method beside a fresh factory closure',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : { read() { return {}; } }; return holder.read();',
      [false, false],
    ],
    [
      'a concise method beside a capturing factory closure',
      'function make(v) { return () => v; } const holder = flag ? { read: make(original) } : { read() { return {}; } }; return holder.read();',
      [true, true],
    ],
    [
      'a boxed input returned by a concise method',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : { read() { return { value: original }; } }; return holder.read();',
      [false, true],
    ],
    [
      'a concise method using its supplied argument',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : { read(value) { return value; } }; return holder.read(original);',
      [true, true],
    ],
    [
      'a concise method using its explicit receiver',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : { read() { return this; } }; return holder.read.call(original);',
      [true, true],
    ],
    [
      'a nested concise method in a factory alternative',
      'function make() { return () => ({}); } const holder = flag ? { group: { read: make() } } : { group: { read() { return original; } } }; return holder.group.read();',
      [true, true],
    ],
    [
      'a copied concise method in a factory alternative',
      'function make() { return () => ({}); } const methods = { read() { return original; } }; const holder = flag ? { read: make() } : { ...methods }; return holder.read();',
      [true, true],
    ],
    [
      'a concise method hidden by a later literal field',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : { read() { return original; }, read: () => ({}) }; return holder.read();',
      [false, false],
    ],
    [
      'a nested concise method replaced on its live holder',
      'function make() { return () => ({}); } const methods = { read() { return original; } }; methods.read = () => ({}); const holder = flag ? { group: { read: make() } } : { group: methods }; return holder.group.read();',
      [false, false],
    ],
    [
      'a nested concise method saved before its holder changes',
      'function make() { return () => ({}); } const methods = { read() { return original; } }; const holder = flag ? { group: { read: make() } } : { group: methods }; const saved = holder.group.read; methods.read = () => ({}); return saved();',
      [true, true],
    ],
    [
      'a copied concise method before a later capturing overwrite',
      'function make() { return () => ({}); } const methods = { read() { return {}; } }; const copied = { ...methods }; methods.read = () => original; const holder = flag ? { read: make() } : copied; return holder.read();',
      [false, false],
    ],
    [
      'a copied concise method before a later fresh overwrite',
      'function make() { return () => ({}); } const methods = { read() { return original; } }; const copied = { ...methods }; methods.read = () => ({}); const holder = flag ? { read: make() } : copied; return holder.read();',
      [true, true],
    ],
    [
      'a concise method copied by Object.assign',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : Object.assign({}, { read() { return original; } }); return holder.read();',
      [true, true],
    ],
    [
      'a concise method overwritten by a later Object.assign source',
      'function make() { return () => ({}); } const holder = flag ? { read: make() } : Object.assign({}, { read() { return original; } }, { read: () => ({}) }); return holder.read();',
      [false, false],
    ],
    [
      'a concise method replaced before the call',
      'function make() { return () => ({}); } const holder = { read() { return original; } }; holder.read = make(); return holder.read();',
      [false, false],
    ],
    [
      'conditionally saved closure returned by a curried factory',
      'function make(value) { return () => () => value; } let read = () => ({}); if (flag) read = make(original)(); return read();',
      [true, true],
    ],
    [
      'assigned closure',
      'function make() { return () => original; } let read; read = make(); return read();',
      [true, true],
    ],
    [
      'replacement of the saved closure',
      'function make() { return () => original; } let read = make(); read = () => ({}); return read();',
      [false, false],
    ],
  ] as const)('traces %s', (_name, body, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'returned-closure.ts',
      `export function read(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect([
      formalBehind(answer, false, CALLEES),
      formalBehind(answer, true, CALLEES),
    ]).toStrictEqual(expected);
  });
});
