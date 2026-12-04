import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { framedCapturedValues } from '../src/compiler/framed-captured-selections.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('a value selected from a saved conditional receiver', () => {
  it.each([
    ['flag ? left : right', false],
    ['flag ? left : otherFlag ? left : right', false],
    ['false ? opaque : right', false],
    ['flag ? left : opaque', true],
    ['flag ? left : intercept', true],
  ] as const)('follows every allocation of %s', (receiver, retainsEarlier) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'saved.ts',
      [
        "const first={label:'one'}, second={label:'two'};",
        'const left={value:first}, right={value:first};',
        'const intercept={get value(){return first;},set value(other){}};',
        `const box={nested:${receiver}};`,
        'const {nested}=box;',
        'box.nested.value=second; box.nested={value:first};',
        'nested.value;',
      ].join('\n'),
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read && isExpressionStatement(read));

    const values = framedCapturedValues(
      { value: read.expression, keys: ['label'] },
      read.expression,
    );
    const labels = new Set(
      values.filter((value) => value.keys.length === 0).map((value) => value.value.getText()),
    );

    expect(labels.has("'one'")).toBe(retainsEarlier);
    expect(labels.has("'two'")).toBe(true);
  });
});
