import { isExpressionStatement } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { framedCapturedValues } from '../src/compiler/framed-captured-selections.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const labels = "const first={label:'one'}, second={label:'two'};";

describe('written values of captured object properties', () => {
  it.each([
    [
      'let box={nested:{value:first}}; const alias=box; box=choose(box); const {nested}=alias; box.nested.value=second; alias.nested={value:first}; nested.value',
      ["'one'", "'two'"],
    ],
    [
      'let box={nested:{value:first}}; const alias=box; box={...box}; const {nested}=alias; box.nested.value=second; alias.nested={value:first}; nested.value',
      ["'two'"],
    ],
    [
      'const inner={value:first}; let box={nested:inner}; const alias=box; box={nested:inner}; const {nested}=alias; box.nested.value=second; alias.nested={value:first}; nested.value',
      ["'two'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; Object.defineProperty(box.nested,"value",{[flag ? "value" : "enumerable"]:second}); box.nested={value:first}; nested.value',
      ["'one'", "'two'"],
    ],
    [
      'const box={nested:{value:{label:3}}}; const {nested}=box; Object.defineProperty(box.nested,"value",{value:first,[flag ? "value" : "enumerable"]:second}); box.nested={value:first}; nested.value',
      ["'one'", "'two'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; Object.defineProperty(box.nested,"value",{enumerable:true,value:second}); box.nested={value:first}; nested.value',
      ["'two'"],
    ],
    [
      'let box={nested:{value:first}}; const alias=box; box={nested:{value:second}}; const {nested}=alias; box.nested.value=second; alias.nested={value:second}; nested.value',
      ["'one'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; const replacement={value:first}; box.nested=replacement; box.nested.value=second; nested.value',
      ["'one'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; box.nested.value=second; Object.assign(box.nested,{value:first}); box.nested={value:second}; nested.value',
      ["'one'"],
    ],
    [
      'const box={nested:{value:second}}; const {nested}=box; Object.assign(box.nested,{value:first},{value:second}); box.nested={value:first}; nested.value',
      ["'two'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; if(flag){box.nested={value:first}; box.nested.value=second} nested.value',
      ["'one'"],
    ],
    ['const bag={value:first}; const copy={...(bag)}; bag.value=second; copy.value', ["'one'"]],
    [
      'const bag={value:second}; const copy={...(bag as typeof bag)}; bag.value=first; copy.value',
      ["'two'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; box.nested.value=second; if(flag) box.nested={value:first}; nested.value',
      ["'two'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; box.nested.value=second; box.nested={value:first}; nested.value',
      ["'two'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; box.nested={value:first}; box.nested.value=second; nested.value',
      ["'one'"],
    ],
    [
      'const box={nested:{value:first}}; const {nested}=box; if(flag) box.nested={value:first}; box.nested.value=second; nested.value',
      ["'one'", "'two'"],
    ],
    [
      'let current={value:first}; const box={nested:current}; const saved=box.nested; current={value:second}; saved.value',
      ["'one'"],
    ],
    [
      'let current={value:second}; const box={nested:current}; current={value:first}; box.nested.value',
      ["'two'"],
    ],
    [
      'let current={value:first}; const box={nested:current}; current.value=second; current={value:first}; box.nested.value',
      ["'two'"],
    ],
    [
      'let current={value:first}; const box={nested:current}; current={value:first}; current.value=second; box.nested.value',
      ["'one'"],
    ],
    [
      'let current={value:first}; const box={nested:current}; current.value=second; box.nested.value',
      ["'two'"],
    ],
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

  it('retains a getter result when a setter may intercept the assignment', () => {
    const code =
      'const box={nested:{get value(){return first},set value(v){log(v)}}}; const {nested}=box; box.nested.value=second; box.nested={value:second}; nested.value';

    expect(writtenLabels(code)).toContain("'one'");
  });

  it('keeps writes through a holder getter whose setter can preserve its original object', () => {
    const code =
      'const held={value:first}; const box={get nested(){return held},set nested(v){log(v)}}; const {nested}=box; box.nested={value:first}; box.nested.value=second; nested.value';

    expect(writtenLabels(code)).toContain("'two'");
  });

  it('keeps a helper write whose invocation can follow a direct write', () => {
    const code =
      'const box={nested:{value:first}}; const {nested}=box; const install=()=>{box.nested.value=second}; box.nested.value=first; install(); box.nested={value:first}; nested.value';

    expect(writtenLabels(code)).toContain("'two'");
  });

  it('keeps a later write when the saved object is put back in its holder', () => {
    const source =
      'const box={nested:{value:first}}; const {nested}=box; box.nested={value:first}; box.nested=nested; box.nested.value=second; nested.value';

    expect(writtenLabels(source)).toContain("'two'");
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
