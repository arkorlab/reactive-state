import {
  type Expression,
  type SourceFile,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { memberWriteSelections } from '../src/compiler/native-proto-member-writes.ts';
import { overridesHasOwnProperty } from '../src/compiler/native-proto-own-methods.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { superReachesBase } from '../src/compiler/write-handed-native-super.ts';

/** The test's selection, written last in its fixture. */
function lastValue(source: SourceFile): Expression {
  const statement = source.statements.at(-1);
  assert(statement !== undefined && isExpressionStatement(statement));
  return statement.expression;
}

describe('source origins written into a member', () => {
  it.each([
    { body: 'Object.assign(holder, info);', key: 'label', expected: [['info', ['label']]] },
    { body: 'Object.assign(...[holder], info);', key: 'label', expected: [['info', ['label']]] },
    {
      body: 'Object.assign(holder, ...sources, info);',
      key: 'label',
      expected: [
        ['sources', [undefined, 'label']],
        ['info', ['label']],
      ],
    },
    { body: 'Reflect.set(holder, ...["label", next]);', key: 'label', expected: [['next', []]] },
    {
      body: 'let args = [holder, "label", next]; Reflect.set(...args);',
      key: 'label',
      expected: [['args', [undefined]]],
    },
    {
      body: 'let args = [{}, "label", next]; Reflect.set(...args);',
      key: 'label',
      expected: [],
    },
    {
      body: 'Reflect.set(holder, ...entries, next);',
      key: 'label',
      expected: [
        ['entries', [undefined]],
        ['next', []],
      ],
    },
    { body: 'Reflect.set({}, "label", next, holder);', key: 'label', expected: [['next', []]] },
    {
      body: 'Reflect.set({}, "label", next, ...options, holder);',
      key: 'label',
      expected: [['next', []]],
    },
    { body: 'Reflect.set(holder, "label", next, {});', key: 'label', expected: [] },
    {
      body: 'Object.defineProperty(holder, ...["label", { value: next }]);',
      key: 'label',
      expected: [['{ value: next }', ['value']]],
    },
    {
      body: 'Object.defineProperties(...[holder, { label: { value: next } }]);',
      key: 'label',
      expected: [['{ label: { value: next } }', ['label', 'value']]],
    },
    {
      body: '[holder.label = fallback] = [];',
      key: 'label',
      expected: [
        ['[]', ['0']],
        ['fallback', []],
      ],
    },
    {
      body: '[holder.label = fallback] = [next];',
      key: 'label',
      expected: [
        ['[next]', ['0']],
        ['fallback', []],
      ],
    },
    {
      body: '[untouched, holder.label] = [first, second];',
      key: 'label',
      expected: [['[first, second]', ['1']]],
    },
    {
      body: 'for ({ selected: holder.label } of rows) {}',
      key: 'label',
      expected: [['rows', [undefined, 'selected']]],
    },
    { body: 'for (holder.label in rows) {}', key: 'label', expected: [] },
    { body: 'holder.label += text;', key: 'label', expected: [['holder.label += text', []]] },
  ])('follows the value written by $body', ({ body, key, expected }) => {
    using api = openTypeScript();
    const source = `const holder = {}; ${body} holder;`;
    using parsed = parseModule(api, 'member.ts', source);
    const selections = memberWriteSelections(lastValue(parsed.sourceFile), [key]);

    expect(selections.map(({ value, keys }) => [value.getText(), keys])).toStrictEqual(expected);
  });

  it.each([
    {
      method: 'Object.defineProperty',
      setup: 'let args = [holder, "label", { value: next }];',
      args: '...args',
      wanted: 'args',
      expected: true,
    },
    {
      method: 'Reflect.defineProperty',
      setup: 'let args = [holder, "label", { value: next }];',
      args: '...args',
      wanted: 'args',
      expected: true,
    },
    {
      method: 'Object.defineProperties',
      setup: 'let args = [holder, { label: { value: next } }];',
      args: '...args',
      wanted: 'args',
      expected: true,
    },
    {
      method: 'Object.assign',
      setup: 'let args = [holder, { label: next }];',
      args: '...args',
      wanted: 'args',
      expected: true,
    },
    {
      method: 'Object.assign',
      setup: 'const args = [{}]; args[0] = holder;',
      args: '...args, info',
      wanted: 'info',
      expected: true,
    },
    {
      method: 'Object.assign',
      setup: '',
      args: '...maybe, holder, info',
      wanted: 'info',
      expected: true,
    },
    {
      method: 'Object.assign',
      setup: '',
      args: '...maybe, ...[holder], info',
      wanted: 'info',
      expected: true,
    },
    {
      method: 'Object.defineProperty',
      setup: '',
      args: '...maybe, holder, "label", descriptor',
      wanted: 'descriptor',
      expected: true,
    },
    {
      method: 'Object.defineProperties',
      setup: '',
      args: '...maybe, holder, descriptors',
      wanted: 'descriptors',
      expected: true,
    },
    {
      method: 'Object.assign',
      setup: 'let args = [holder];',
      args: '{}, ...args, info',
      wanted: 'info',
      expected: false,
    },
    {
      method: 'Object.assign',
      setup: 'let args = [{}];',
      args: '...args, {}, holder, info',
      wanted: 'info',
      expected: false,
    },
    {
      method: 'Object.assign',
      setup: '',
      args: '...maybe, ...[{}, holder], info',
      wanted: 'info',
      expected: false,
    },
    {
      method: 'Object.defineProperty',
      setup: 'let args = [holder];',
      args: '{}, ...args, descriptor',
      wanted: 'descriptor',
      expected: false,
    },
    {
      method: 'Object.defineProperties',
      setup: 'let args = [holder];',
      args: '{}, ...args, descriptors',
      wanted: 'descriptors',
      expected: false,
    },
  ])(
    'checks the first argument of $method after $setup in $args',
    ({ method, setup, args, wanted, expected }) => {
      using api = openTypeScript();
      const source = `const holder = {}; ${setup} ${method}(${args}); holder;`;
      using parsed = parseModule(api, 'member.ts', source);
      const selections = memberWriteSelections(lastValue(parsed.sourceFile), ['label']);

      expect(selections.some(({ value }) => value.getText() === wanted)).toBe(expected);
    },
  );

  it.each([
    { body: '[, ...holder.items] = rows;', keys: ['items', '0'], expected: ['1'] },
    { body: '[, ...holder.items] = rows;', keys: ['items', '2', 'name'], expected: ['3', 'name'] },
    {
      body: 'for ([, ...holder.items] of rows) {}',
      keys: ['items', '0'],
      expected: [undefined, '1'],
    },
    {
      body: '({ list: [, ...holder.items] } = rows);',
      keys: ['items', '0'],
      expected: ['list', '1'],
    },
    {
      body: '({ omit: skip, ...holder.items } = rows);',
      keys: ['items', 'keep'],
      expected: ['keep'],
    },
    {
      body: '({ omit: skip, ...holder.items } = rows);',
      keys: ['items', 'omit'],
      expected: undefined,
    },
  ])('projects $keys back through $body', ({ body, keys, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'rest.ts', `const holder = {}; ${body} holder;`);
    const selections = memberWriteSelections(lastValue(parsed.sourceFile), keys);

    expect(
      selections.map(({ value, keys: sourceKeys }) => [value.getText(), sourceKeys]),
    ).toStrictEqual(expected === undefined ? [] : [['rows', expected]]);
  });

  it.each([
    { declaration: '[]', body: 'holder.push(next);', key: '0', values: ['next'] },
    { declaration: '[]', body: 'holder.splice(0, 0, next);', key: '0', values: ['next'] },
    {
      declaration: '[]',
      body: 'holder.splice(...[0, 0] as const, next);',
      key: '0',
      values: ['next'],
    },
    {
      declaration: '{ push(value: string) { this.last = value; } }',
      body: 'holder.push(next);',
      key: '0',
      values: [],
    },
    { declaration: '[0, 0, 0]', body: 'holder.fill(next, 2);', key: '0', values: [] },
    { declaration: '[0, 0, 0]', body: 'holder.fill(next, 2);', key: '2', values: ['next'] },
    { declaration: '[0]', body: 'holder.fill(...[], next);', key: '0', values: ['next'] },
    { declaration: '[0, 1]', body: 'holder.fill(...[next, 1]);', key: '0', values: [] },
    { declaration: '[0, 1]', body: 'holder.fill(...[next, 1]);', key: '1', values: ['next'] },
    {
      declaration: '[0]',
      body: 'holder.fill(...choices, next);',
      key: '0',
      values: ['choices', 'next'],
    },
  ])('follows the elements written by $body at $key', ({ body, declaration, key, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array.ts', `const holder = ${declaration}; ${body} holder;`);

    expect(
      memberWriteSelections(lastValue(parsed.sourceFile), [key]).map(({ value }) =>
        value.getText(),
      ),
    ).toStrictEqual(values);
  });

  it.each([
    { source: 'let holder: string[] = []; holder.push(next);', written: 'next' },
    { source: 'const holder = new Array<string>(); holder.push(next);', written: 'next' },
    {
      source:
        'const holder: string[] = []; function add(list: string[], value: string) { list.push(value); } add(holder, next);',
      written: 'value',
    },
  ])('follows a written element through $source', ({ source, written }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array.ts', `${source} holder;`);

    expect(
      memberWriteSelections(lastValue(parsed.sourceFile), ['0']).map(({ value }) =>
        value.getText(),
      ),
    ).toStrictEqual([written]);
  });
});

describe('answers of getters installed on a local holder', () => {
  it.each([
    {
      code: 'let targets = [holder]; const descriptor = { get() { return sample; } }; Object.defineProperty(...targets, "label", descriptor);',
      key: 'label',
      values: ['sample'],
    },
    {
      code: 'let targets = [holder]; const map = { label: { get: () => sample }, other: { get: () => spare } }; Object.defineProperties(...targets, map);',
      key: 'label',
      values: ['sample'],
    },
    {
      code: 'let targets = [holder]; const descriptor = { get: () => sample }; Reflect.defineProperty({}, ...targets, descriptor);',
      key: 'label',
      values: [],
    },
    {
      code: 'Object.defineProperty(holder, "label", { get() { return sample; } });',
      key: 'label',
      values: ['sample'],
    },
    {
      code: 'Reflect.defineProperty(holder, "label", { get: () => sample });',
      key: 'label',
      values: ['sample'],
    },
    {
      code: 'const get = () => sample; const desc = { get }; const alias = desc; Object.defineProperty(holder, "label", alias);',
      key: 'label',
      values: ['sample'],
    },
    {
      code: 'const desc = { get() { return sample; } }; const map = { label: desc, other: { get: () => spare } }; Object.defineProperties(holder, map);',
      key: 'label',
      values: ['sample'],
    },
    {
      code: 'const map = { label: { get() { return sample; } }, other: { get: () => spare } }; Object.defineProperties(holder, map);',
      key: undefined,
      values: ['sample', 'spare'],
    },
    {
      code: 'Object.defineProperty(holder, "label", { get() { function nested() { return spare; } return sample; } });',
      key: 'label',
      values: ['sample'],
    },
    {
      code: 'Object.defineProperty(holder, "label", { get() { return sample; } });',
      key: 'other',
      values: [],
    },
    {
      code: 'Object.defineProperties(holder, { label: { value: sample }, other: { get: () => spare } });',
      key: 'label',
      values: [],
    },
    {
      code: 'Object.defineProperty(holder, "label", { set(value) { record(value); } });',
      key: 'label',
      values: [],
    },
  ])('retains the getter result in $code at $key', ({ code, key, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'getter.ts', `const holder = {}; ${code} holder;`);
    const written = memberWriteSelections(lastValue(parsed.sourceFile), [key, 'title']);

    const answers = written.filter((entry) => entry.keys.length === 1);

    expect(new Set(answers.map((entry) => entry.value.getText()))).toStrictEqual(new Set(values));
    expect(answers.map((entry) => entry.keys)).toStrictEqual(values.map(() => ['title']));
  });
});

describe('unresolved descriptor getters', () => {
  it.each([
    ['Object.defineProperty(holder, "label", descriptor);', true],
    ['Object.defineProperties(holder, descriptors);', true],
    ['Object.defineProperties(holder, { label: { get: read } });', true],
    ['Reflect.defineProperty(holder, "label", { get: flag ? () => sample : read });', true],
    ['Object.defineProperties(holder, { other: { get: read } });', false],
    ['Object.defineProperty(holder, "label", { set(value) {} });', false],
    ['Object.defineProperty(holder, "label", { get: undefined });', false],
  ] as const)('retains the unread result of %s', (code, uncertain) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'getter.ts', `const holder = {}; ${code} holder;`);
    const writes = memberWriteSelections(lastValue(parsed.sourceFile), ['label', 'title']);

    expect(writes.some((write) => write.unreadGetter === true)).toBe(uncertain);
    expect(
      writes.some(({ value, keys }) => value.getText() === 'sample' && keys[0] === 'title'),
    ).toBe(code.includes('sample'));
  });
});

describe('a source-known own-property reader', () => {
  it.each([
    { source: `const bag = JSON.parse('{"name":"sample"}');`, overrides: false },
    {
      source: `const text = \`{"name":"sample"}\`; const bag = JSON.parse(text);`,
      overrides: false,
    },
    { source: `const bag = JSON.parse('{"hasOwnProperty":"sample"}');`, overrides: true },
    { source: 'const bag = JSON.parse(readText());', overrides: true },
    {
      source: `const bag = JSON.parse('{"name":"sample"}', (_key, value) => value);`,
      overrides: true,
    },
    { source: 'const bag = { name: "sample" };', overrides: false },
    {
      source: 'const proto = {}; const bag = { __proto__: proto }; proto.hasOwnProperty = reader;',
      overrides: true,
    },
    {
      source:
        'const proto = {}; const parent = { __proto__: proto }; const bag = { __proto__: parent }; const alias = proto; alias.hasOwnProperty = reader;',
      overrides: true,
    },
    {
      source: 'const proto = {}; const bag = Object.create(proto); proto.hasOwnProperty = reader;',
      overrides: true,
    },
    {
      source: 'const proto = {}; const bag = Object.create(proto); proto.name = "ok";',
      overrides: false,
    },
    {
      source:
        'const proto = {}; const bag = { __proto__: proto }; const other = {}; other.hasOwnProperty = reader;',
      overrides: false,
    },
    {
      source: 'const bag = {}; ({ reader: bag.hasOwnProperty } = { reader: () => false });',
      overrides: true,
    },
    { source: 'const bag = {}; ({ label: bag.name } = { label: "sample" });', overrides: false },
    {
      source: 'const bag = Object.assign({}, { ["__proto__"]: { name: "sample" } });',
      overrides: true,
    },
    {
      source:
        'Object.defineProperty(Object.prototype, "hasOwnProperty", { writable: true }); const bag = { name: "sample" };',
      overrides: true,
    },
  ])('classifies the receiver of $source', ({ source, overrides }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'property.ts', `${source} bag.hasOwnProperty('name');`);
    const call = lastValue(parsed.sourceFile);
    assert(isCallExpression(call) && isPropertyAccessExpression(call.expression));
    const bag = call.expression.expression;
    assert(isIdentifier(bag));

    expect(overridesHasOwnProperty(bag, call)).toBe(overrides);
  });
});

describe('use of a borrowed base receiver', () => {
  it.each([
    { body: 'return super.options.label;', reaches: false },
    { body: 'return super.caption();', reaches: false },
    { body: 'super.options.label = label;', reaches: true },
    { body: 'delete super.options.label;', reaches: true },
    { body: 'super.options.refresh();', reaches: true },
  ])('detects an effect of $body', ({ body, reaches }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'base.ts', `class Card extends Base { print() { ${body} } }`);
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(superReachesBase(node, new Set())).toBe(reaches);
  });
});
