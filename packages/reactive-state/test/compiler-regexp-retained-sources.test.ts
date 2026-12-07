import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { framedSelectedValues } from '../src/compiler/framed-forwarded-selections.ts';
import { nativeRegExpSource, nativeRegExpSources } from '../src/compiler/native-regexp-sources.ts';
import { regexpEnumerationSelections } from '../src/compiler/render-regexp-enumeration.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('identity of function-form RegExp results', () => {
  it.each([
    ['const input = /literal/g;', 'RegExp(input, void 0)', '/literal/g'],
    ['const input = /literal/g; const missing = void 0;', 'RegExp(input, missing)', '/literal/g'],
    ['const input = /literal/g;', 'RegExp(input, (0, void 0))', '/literal/g'],
    ['const input = /literal/g;', 'RegExp(input, void observe())', 'RegExp(input, void observe())'],
    ['const input = /literal/g;', 'RegExp(input, unknownFlags)', 'RegExp(input, unknownFlags)'],
    ['const input = /literal/g;', "RegExp(input, '')", "RegExp(input, '')"],
    [
      "const input = /literal/g; const undefined = 'i';",
      'RegExp(input, undefined)',
      'RegExp(input, undefined)',
    ],
    ['', "RegExp(RegExp('pattern'))", "RegExp('pattern')"],
    ["const inner = RegExp('pattern'); const alias = inner;", 'RegExp(alias)', "RegExp('pattern')"],
    ["const inner = RegExp('pattern', 'g');", 'RegExp(inner)', "RegExp('pattern', 'g')"],
    ["const inner = RegExp('pattern');", 'new RegExp(inner)', 'new RegExp(inner)'],
    ['', "RegExp('pattern')", "RegExp('pattern')"],
  ])('reads the original construction of %s %s', (setup, expression, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'regexp-retained.ts', `${setup} ${expression};`);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(nativeRegExpSource(statement.expression)?.getText()).toBe(expected);
  });

  it('deduplicates two exported bindings of the same construction without merging a new copy', () => {
    using api = openTypeScript();
    const holder = 'regexp-retained.ts';
    using parsed = parseModule(
      api,
      holder,
      `const inner = RegExp('pattern');
       const equivalent = RegExp(inner);
       export const patterns = [inner, equivalent, new RegExp(inner)];`,
    );
    const reading = { parse: () => parsed.sourceFile };
    const patterns = nativeRegExpSources({ holder, name: 'patterns', path: [] }, reading, true);

    const names = patterns.map((value) => value.getText());
    const ordered = names.toSorted((left, right) => left.localeCompare(right));

    expect(ordered).toStrictEqual(['new RegExp(inner)', "RegExp('pattern')"]);
  });
});

describe('written values of RegExp enumeration inputs', () => {
  it.each([
    { call: 'Object.values(box)', keys: ['0'], expected: '/updated/' },
    { call: 'Object.values((box))', keys: ['0'], expected: '/updated/' },
    { call: 'Object.entries((box))', keys: ['0', '1'], expected: '/updated/' },
    { call: 'Object.values((box))', keys: ['1'], expected: '/sibling/' },
  ])('$call reads the member at $keys', ({ call, keys, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'regexp-enumeration.ts',
      `const box = { selected: /initial/, sibling: /sibling/ };
       box.selected = /updated/;
       ${call};`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    const { expression } = statement;
    assert(isCallExpression(expression));

    const selections = regexpEnumerationSelections(expression, keys);
    const values = selections?.flatMap(({ value, keys: path }) => {
      assert(path.every((key) => key !== undefined));
      const picked = framedSelectedValues(value, path, expression);
      return picked.map((entry) => ({ value: entry.value.getText(), keys: entry.keys }));
    });

    expect(values).toStrictEqual([{ value: expected, keys: [] }]);
  });
});
