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

describe('a saved object after defining its former property', () => {
  it.each([
    ["{value: {}, [flag ? 'value' : 'enumerable']: {}}", false],
    ["{value: fresh, [flag ? 'value' : 'enumerable']: {}}", false],
    ["{value: initial, [flag ? 'value' : 'enumerable']: {}}", true],
    ["{value: {}, [flag ? 'value' : 'enumerable']: initial}", true],
    ["{[flag ? 'value' : 'enumerable']: {}}", true],
  ] as const)('preserves the original object identity for %s', (descriptor, reachesOriginal) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'descriptor.ts',
      [
        "const first={label:'before'}, second={label:'after'};",
        'const initial={value:first}, fresh={}, box={nested:initial};',
        'const {nested}=box;',
        `Object.defineProperty(box, 'nested', ${descriptor});`,
        'box.nested.value=second; nested.value;',
      ].join('\n'),
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read && isExpressionStatement(read));

    const selected = framedCapturedValues(
      { value: read.expression, keys: ['label'] },
      read.expression,
    );
    const labels = selected
      .filter((entry) => entry.keys.length === 0)
      .map((entry) => entry.value.getText());

    expect(labels).toContain("'before'");
    expect(labels.includes("'after'")).toBe(reachesOriginal);
  });
});
