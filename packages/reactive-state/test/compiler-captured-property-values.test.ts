import { isExpressionStatement } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { framedCapturedValues } from '../src/compiler/framed-captured-selections.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const labels = "const first={label:'one'}, second={label:'two'};";

describe('written values of captured object properties', () => {
  it.each([
    ['const item={value:first}; const {value}=item; item.value=second; value', ["'one'"]],
    ['const item={value:second}; const {value}=item; item.value=first; value', ["'two'"]],
    ['const item={value:first}; const copy={...item}; item.value=second; copy.value', ["'one'"]],
    ['const item={value:second}; const copy={...item}; item.value=first; copy.value', ["'two'"]],
    ['const item={value:first}; const copy=item; item.value=second; copy.value', ["'two'"]],
    ['const tools={nested:{value:first}}; const nested=tools.nested; nested.value', ["'one'"]],
    [
      'const tools={nested:{value:first}}; const nested=tools.nested; tools.nested={value:second}; nested.value',
      ["'one'"],
    ],
    [
      'const variants=flag ? {a:{value:first},b:{value:second}} : {a:{value:second},b:{value:second}}; const {a,b}=variants; const item=pick ? a : b; item.value',
      ["'one'", "'two'"],
    ],
    [
      'const overrides={value:second}; const item={value:first,...overrides}; item.value',
      ["'two'"],
    ],
    [
      'const overrides={other:second}; const item={value:first,...overrides}; item.value',
      ["'one'"],
    ],
    [
      'const overrides=flag ? {value:second} : {}; const item={value:first,...overrides}; item.value',
      ["'one'", "'two'"],
    ],
    [
      'const item={value:{label:0}}; const copy={...item}; item.value.label="changed"; copy.value',
      ['"changed"'],
    ],
  ] as const)('reads the written labels in %s', (source, expected) => {
    expect(writtenLabels(source)).toStrictEqual(new Set(expected));
  });
});

function writtenLabels(source: string): ReadonlySet<string> {
  using api = openTypeScript();
  using parsed = parseModule(api, 'sample.ts', `${labels}${source};`);
  const read = parsed.sourceFile.statements.at(-1);
  if (read === undefined || !isExpressionStatement(read)) throw new Error('missing value');
  const selected = framedCapturedValues(
    { value: read.expression, keys: ['label'] },
    read.expression,
  );
  return new Set(
    selected.filter((each) => each.keys.length === 0).map((each) => each.value.getText()),
  );
}
