import { describe, expect, it } from 'vitest';

import { commonJSExportsIn } from '../src/compiler/commonjs-export-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function publications(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'helpers.ts', code);
  return parsed.sourceFile.statements.flatMap((statement) =>
    commonJSExportsIn(statement).map(({ value }) => value.getText(parsed.sourceFile)),
  );
}

describe('the initialization of CommonJS exports', () => {
  it('skips a target delivered by a tuple spread', () => {
    const call = 'Object.assign(...[exports, values])';

    expect(new Set(publications(call))).toStrictEqual(new Set([call, 'values']));
  });

  it('evaluates class and member decorator expressions', () => {
    expect(
      publications('@make(exports.a = fn) class View { @make(exports.b = data) read() {} }'),
    ).toStrictEqual(['fn', 'data']);
  });

  it('evaluates only defaults a fixed spread can select', () => {
    expect(publications('function init(x = (exports.a = data)) {} init(...[1]);')).toStrictEqual(
      [],
    );
    expect(publications('function init(x = (exports.a = data)) {} init(...[]);')).toStrictEqual([
      'data',
    ]);
  });

  it('evaluates generator defaults when the iterator is created', () => {
    expect(
      publications('function* rows(x = (exports.a = data)) { exports.b = later; } rows();'),
    ).toStrictEqual(['data']);
  });

  it('visits the synchronous prefix of a directly called async function', () => {
    expect(
      publications(
        'async function init() { exports.a = first; await ready(); exports.b = later; } init();',
      ),
    ).toStrictEqual(['first']);
  });

  it.each([
    {
      source:
        'function init() { exports.a = original; } init = () => { exports.b = replacement; }; init();',
      values: ['replacement'],
      what: 'uses an earlier direct replacement',
    },
    {
      source:
        'function init() { exports.a = original; } const run = init; init = () => { exports.b = replacement; }; run();',
      values: ['original'],
      what: 'preserves an earlier immutable capture',
    },
    {
      source:
        'function init() { exports.a = original; } init(); init = () => { exports.b = replacement; };',
      values: ['original'],
      what: 'preserves an earlier call',
    },
    {
      source: 'function init() { exports.a = original; } init = load(); init();',
      values: [],
      what: 'leaves an opaque replacement unresolved',
    },
  ])('$what', ({ source, values }) => {
    expect(publications(source)).toStrictEqual(values);
  });

  it.each([
    {
      body: 'const before = (exports.a = first), item = await ready(exports.b = input), after = (exports.c = later); exports.d = after;',
      values: ['first', 'input'],
      what: 'stops in an awaited initializer',
    },
    {
      body: 'exports.a = first; await (exports.b = input, await ready(), exports.c = later); exports.d = after;',
      values: ['first', 'input'],
      what: 'stops at an inner await in a sequence',
    },
    {
      body: 'const value = await (flag ? await ready(exports.a = x) : ready(exports.a = y)); exports.b = later;',
      values: ['x', 'y'],
      what: 'keeps possible operand work before a definite await',
    },
    {
      body: 'for await (const item of (exports.a = input, [])) { exports.b = later; } exports.c = after;',
      values: ['input'],
      what: 'stops before the first pass of for await',
    },
    {
      body: 'for (const item of values) { exports.a = input; } exports.b = next;',
      values: ['input', 'next'],
      what: 'keeps publications from an ordinary for-of loop',
    },
  ])('$what', ({ body, values }) => {
    expect(publications(`async function init() { ${body} } init();`)).toStrictEqual(values);
  });
});
