import { isElementAccessExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { clonedBodyStream } from '../src/compiler/clone-body-streams.ts';
import { nativeMemberSources } from '../src/compiler/native-element-sources.ts';
import { ARRAY_OWN, rememberPrototypeLending } from '../src/compiler/native-prototype-lending.ts';
import { rememberPrototypeSlots } from '../src/compiler/native-prototype-slots.ts';
import { rememberPrototypeWrites } from '../src/compiler/native-prototype-writes.ts';
import { unknownSlotInputs } from '../src/compiler/render-regexp-unknown-slots.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('a retained body stream', () => {
  it.each([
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
  ])('reports the provenance of %s as unresolved', (source) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'lending.ts', source);

    expect(rememberPrototypeLending(['lending.ts'], () => parsed.sourceFile)).toBe('lending.ts');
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
});
