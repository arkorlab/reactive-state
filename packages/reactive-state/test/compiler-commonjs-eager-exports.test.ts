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
});
