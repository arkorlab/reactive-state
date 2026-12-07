import { isElementAccessExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { clonedBodyStream } from '../src/compiler/clone-body-streams.ts';
import { nativeMemberSources } from '../src/compiler/native-element-sources.ts';
import {
  ARRAY_OWN,
  lentValues,
  rememberPrototypeLending,
} from '../src/compiler/native-prototype-lending.ts';
import { rememberPrototypeSlots } from '../src/compiler/native-prototype-slots.ts';
import { rememberPrototypeWrites } from '../src/compiler/native-prototype-writes.ts';
import { unknownSlotInputs } from '../src/compiler/render-regexp-unknown-slots.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('a retained body stream', () => {
  it.each([
    {
      factory: "new Response('sample')",
      capture: 'let stream; stream ??= response.body;',
      retained: true,
    },
    {
      factory: "new Response('sample')",
      capture: 'const stream = response.body ?? null;',
      retained: true,
    },
    {
      factory: "new Response('sample')",
      capture: 'const stream = ready ? response.body : null;',
      retained: true,
    },
    {
      factory: "new Response('sample')",
      capture: 'const label = response.body && "ready";',
      retained: false,
    },
    {
      factory: "new Response('sample')",
      capture: 'const stream = false ? response.body : null;',
      retained: false,
    },
    {
      factory: "new Response('sample')",
      capture: 'publish(ready ? response.body : null);',
      retained: false,
    },
    {
      factory: `Response.json({ label: 'sample' })`,
      capture: 'const stream = response.body;',
      retained: true,
    },
    {
      factory: `Response.json.call(Response, { label: 'sample' })`,
      capture: 'const stream = response.body;',
      retained: true,
    },
    {
      factory: `Response.json.apply(Response, [{ label: 'sample' }])`,
      capture: 'const stream = response.body;',
      retained: true,
    },
    {
      factory: `new Response('sample')`,
      capture: 'let stream; ({ body: stream } = response);',
      retained: true,
    },
    {
      factory: `new Response('sample')`,
      capture: 'let status; ({ status } = response);',
      retained: false,
    },
  ])('finds captures of $factory by $capture', ({ capture, factory, retained }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'body.ts', `const response = ${factory}; ${capture} response;`);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(clonedBodyStream(statement.expression)).toBe(retained);
  });
});

describe('an array property key', () => {
  it.each([
    { key: 'length', indexed: true },
    { key: '0', indexed: true },
    { key: '4294967294', indexed: true },
    { key: '4294967295', indexed: false },
    { key: '9007199254740991', indexed: false },
  ])('classifies $key', ({ indexed, key }) => {
    expect(ARRAY_OWN.test(key)).toBe(indexed);
  });
});

describe('writes that leave an inherited value unknown', () => {
  it.each([
    'for ([Object.prototype.label] of labels) {}',
    `Reflect.set(Object.prototype, 'label', 'sample', receiver);`,
    `Array.prototype.__proto__ = { label: 'sample' };`,
    `Reflect.set(Array.prototype, '__proto__', { label: 'sample' });`,
    `Object.assign(Array.prototype, { ['__proto__']: { label: 'sample' } });`,
    `const __proto__ = {}; Object.assign(Array.prototype, { __proto__ });`,
    `({ x: Array.prototype.label = 'fallback' } = { x: 'sample' });`,
    `[Array.prototype.label = 'fallback'] = ['sample'];`,
    [
      'const initial = Array.prototype;',
      'const first = initial; const second = first; const third = second; const fourth = third;',
      'const fifth = fourth; const sixth = fifth; const seventh = sixth; const eighth = seventh;',
      "eighth.label = 'sample';",
    ].join('\n'),
  ])('reports the provenance of %s as unresolved', (source) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'lending.ts', source);

    expect(rememberPrototypeLending(['lending.ts'], () => parsed.sourceFile)).toBe('lending.ts');
  });

  it.each(['export { held as exposed };', 'export default held;'])(
    'treats a native prototype made available by %s as unread',
    (exported) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'lending.ts', `const held = Array.prototype; ${exported}`);

      expect(rememberPrototypeLending(['lending.ts'], () => parsed.sourceFile)).toBe('lending.ts');
    },
  );

  it('keeps a local prototype binding when its name is only an export alias', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'lending.ts',
      'const held = Array.prototype; const label = "sample"; export { label as held };',
    );

    expect(rememberPrototypeLending(['lending.ts'], () => parsed.sourceFile)).toBeUndefined();
  });

  it.each([
    'let label; ({ label = Array.prototype.label } = input);',
    'let label; ({ [Array.prototype.label]: label } = input);',
  ])('leaves a pattern read alone in %s', (source) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'lending.ts', source);

    expect(rememberPrototypeLending(['lending.ts'], () => parsed.sourceFile)).toBeUndefined();
  });

  it.each([
    `const initial = Array.prototype; const alias = initial; alias.label = 'sample';`,
    `const values = [Array.prototype.label = 'sample'];`,
    `const entry = { x: Array.prototype.label = 'sample' };`,
    `function Local() {} Local = Array; Local.prototype.label = 'sample';`,
    `class Local {} Local = Array; Local.prototype.label = 'sample';`,
    `Reflect.set(Array.prototype, 'label', 'sample');`,
    `Object.assign(Array.prototype, { __proto__: {}, label: 'sample' });`,
    `const alias = 'local'; export { alias }; for (const alias = Array.prototype; false;) alias.label = 'sample';`,
  ])('keeps the named value of a direct assignment in %s', (source) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'lending.ts', source);
    const file = parsed.sourceFile;

    expect(rememberPrototypeLending(['lending.ts'], () => file)).toBeUndefined();
    expect(
      lentValues(file, ['Array.prototype'], 'label').map((value) => value.getText()),
    ).toStrictEqual(["'sample'"]);
  });

  it.each([
    'function Local() {}',
    'class Local {}',
    'function Local() {} { let Local; Local = Array; }',
  ])('keeps the unmodified prototype local to %s', (declaration) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'lending.ts',
      `${declaration} Local.prototype.label = 'sample';`,
    );
    const file = parsed.sourceFile;

    expect(rememberPrototypeLending(['lending.ts'], () => file)).toBeUndefined();
    expect(lentValues(file, ['Array.prototype'], 'label')).toStrictEqual([]);
  });

  it.each([
    `Object.defineProperty(Array.prototype, '__proto__', { value: 'sample' });`,
    `Reflect.defineProperty(Array.prototype, '__proto__', { value: 'sample' });`,
  ])('keeps the own data property defined by %s', (source) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'lending.ts', source);
    const file = parsed.sourceFile;

    expect(rememberPrototypeLending(['lending.ts'], () => file)).toBeUndefined();
    expect(
      lentValues(file, ['Array.prototype'], '__proto__').map((value) => value.getText()),
    ).toStrictEqual(["'sample'"]);
  });

  it.each([
    { key: '__proto__', unread: undefined },
    { key: "['__proto__']", unread: 'lending.ts' },
  ])('copies the ordinary field beside $key', ({ key, unread }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'lending.ts',
      `Object.assign(Array.prototype, { ${key}: {}, label: 'sample' });`,
    );
    const file = parsed.sourceFile;

    expect(rememberPrototypeLending(['lending.ts'], () => file)).toBe(unread);
    expect(lentValues(file, ['Array.prototype'], '__proto__')).toStrictEqual([]);
    expect(
      lentValues(file, ['Array.prototype'], 'label').map((value) => value.getText()),
    ).toStrictEqual(["'sample'"]);
  });

  it('keeps the union only for the module shared between applications', () => {
    using api = openTypeScript();
    using a = parseModule(api, 'a.ts', `Array.prototype.label = 'a';`);
    using b = parseModule(api, 'b.ts', `Array.prototype.label = 'b';`);
    using common = parseModule(api, 'common.ts', 'export {};');
    for (const module of [a, b]) {
      const file = module.sourceFile;
      rememberPrototypeLending([file.fileName, 'common.ts'], (name) =>
        name === 'common.ts' ? common.sourceFile : file,
      );
    }
    const labels = (file: typeof a.sourceFile) =>
      lentValues(file, ['Array.prototype'], 'label').map((value) => value.getText());

    expect(labels(a.sourceFile)).toStrictEqual(["'a'"]);
    expect(labels(b.sourceFile)).toStrictEqual(["'b'"]);
    expect(new Set(labels(common.sourceFile))).toStrictEqual(new Set(["'a'", "'b'"]));
  });

  it('keeps an unread key open to ordinary named prototype data', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'member.ts',
      `Object.prototype.label = 'sample'; const holder = {}; holder[key];`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isElementAccessExpression(statement.expression),
    );
    const value = statement.expression;
    rememberPrototypeWrites(['member.ts'], () => parsed.sourceFile);

    expect(
      nativeMemberSources(value, { keys: [], point: statement, value }, true)?.map(
        ({ keys }) => keys,
      ),
    ).toBeUndefined();
  });
});

describe('a fresh array with an unread numeric slot', () => {
  it.each([
    { made: 'Array(3)', values: [] },
    { made: `new Array('label')`, values: ["'label'"] },
  ])('reads the elements written by $made', ({ made, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'slot.ts', `${made}[id.length % 2];`);
    const statement = parsed.sourceFile.statements[0];
    assert(statement !== undefined && isExpressionStatement(statement));
    rememberPrototypeSlots(['slot.ts'], () => parsed.sourceFile);

    expect(
      unknownSlotInputs(statement.expression, statement)?.map((value) => value.getText()),
    ).toStrictEqual(values);
  });

  it.each([
    ['Object.defineProperty(item, "field", descriptor);', false],
    ['Reflect.defineProperty(item, "field", { get: read });', false],
    ['Object.defineProperties(item, descriptors);', false],
    ['Object.defineProperties(item, { field: descriptor });', false],
    ['Object.defineProperty(item, "field", { get: flag ? read : () => 1 });', false],
    ['Object.defineProperty(item, "field", { get: undefined });', true],
    ['Object.defineProperty(item, "field", { get() { return 1; } });', true],
    ['Object.defineProperty(item, "field", { value: "fixed" });', true],
    ['Object.defineProperty({}, "field", descriptor);', true],
  ] as const)('retains an uncertain getter input for %s', (definition, fixed) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'slot.ts',
      `import { read, descriptor, descriptors, flag } from "./provider"; function make() { const item = {}; ${definition} return [item]; } make()[id.length % 2];`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    rememberPrototypeSlots(['slot.ts'], () => parsed.sourceFile);

    expect(
      unknownSlotInputs(statement.expression, statement)?.map((value) => value.getText()),
    ).toStrictEqual(fixed ? ['item'] : undefined);
  });

  it.each([
    {
      what: 'an item read within a for-of loop',
      body: 'for (const item of input) return [item]; return [];',
      actual: '[]',
      values: undefined,
    },
    {
      what: 'a key read within a for-in loop',
      body: 'for (const item in input) return [item]; return [];',
      actual: '{}',
      values: undefined,
    },
    {
      what: 'an item held after a for-of loop',
      body: 'for (var item of input) {} return [item];',
      actual: '[]',
      values: undefined,
    },
    {
      what: 'a value read within a catch block',
      body: 'try { throw input; } catch (item) { return [item]; }',
      actual: "'sample'",
      values: undefined,
    },
    {
      what: 'an object default from the call',
      body: 'const { item = input } = {}; return [item];',
      actual: "'sample'",
      values: undefined,
    },
    {
      what: 'an array default from the call',
      body: 'const [item = input] = []; return [item];',
      actual: "'sample'",
      values: undefined,
    },
    {
      what: 'a local literal default',
      body: 'const { item = "label" } = {}; return [item];',
      actual: 'undefined',
      values: ['item'],
    },
    {
      what: 'a per-call property on a local object',
      body: 'const item = {}; item.current = input; return [item];',
      actual: '"value"',
      values: undefined,
    },
    {
      what: 'a per-call property installed through an alias',
      body: 'const item = {}; const alias = item; alias.current = input; return [item];',
      actual: '"value"',
      values: undefined,
    },
    {
      what: 'a per-call property on a helper-created object',
      body: 'const item = Object.create(null); item.current = input; return [item];',
      actual: '"value"',
      values: undefined,
    },
    {
      what: 'a per-call value in a nested object',
      body: 'const item = { inner: {} }; item.inner.current = input; return [item];',
      actual: '"value"',
      values: undefined,
    },
    {
      what: 'a fixed local property',
      body: 'const item = {}; item.current = "fixed"; return [item];',
      actual: 'null',
      values: ['item'],
    },
    {
      what: 'a per-call property on a different object',
      body: 'const item = {}; const other = {}; other.current = input; return [item];',
      actual: 'null',
      values: ['item'],
    },
    {
      what: 'the current construction target',
      body: 'return [new.target];',
      actual: 'null',
      values: undefined,
    },
    {
      what: 'an arrow capturing the construction target',
      body: 'return [() => new.target];',
      actual: 'null',
      values: undefined,
    },
  ])('reads $what', ({ body, actual, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'slot.ts',
      `function make(input) { ${body} } make(${actual})[id.length % 2];`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    rememberPrototypeSlots(['slot.ts'], () => parsed.sourceFile);

    expect(
      unknownSlotInputs(statement.expression, statement)?.map((value) => value.getText()),
    ).toStrictEqual(values);
  });
});
