import { isExpressionStatement } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { framedCapturedValues } from '../src/compiler/framed-captured-selections.ts';
import { loadsRuntimeModule } from '../src/compiler/native-prototype-globals.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const labels = "const first={label:'one'}, second={label:'two'};";

describe('a helper that puts a saved object back into its holder', () => {
  it.each([
    [
      'declared before the replacement',
      'const restore=()=>{box.nested=nested}; box.nested={value:first}; restore(); box.nested.value=second;',
      ["'one'", "'two'"],
    ],
    [
      'hoisted below the write',
      'box.nested={value:first}; restore(); box.nested.value=second; function restore(){box.nested=nested}',
      ["'one'", "'two'"],
    ],
    [
      'replacing with a fresh object',
      'const reset=()=>{box.nested={value:first}}; box.nested={value:first}; reset(); box.nested.value=second;',
      ["'one'"],
    ],
    ['absent', 'box.nested={value:first}; box.nested.value=second;', ["'one'"]],
  ] as const)('keeps the later write when the helper is %s', (_label, writes, expected) => {
    expect(
      writtenLabels(
        ['const box={nested:{value:first}}; const {nested}=box;', writes, 'nested.value'].join(' '),
      ),
    ).toStrictEqual(expected);
  });

  it('reads a loader factory written after the saved object is restored', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'module.ts',
      "import {createRequire} from 'node:module'; const box={nested:{make:local}}; const {nested}=box; const restore=()=>{box.nested=nested}; box.nested={make:local}; restore(); box.nested.make=createRequire; nested.make(import.meta.url)(name);",
    );
    const last = parsed.sourceFile.statements.at(-1);

    expect(
      last !== undefined && isExpressionStatement(last) && loadsRuntimeModule(last.expression),
    ).toBe(true);
  });
});

function writtenLabels(source: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'sample.ts', `${labels}${source};`);
  const read = parsed.sourceFile.statements.at(-1);
  if (read === undefined || !isExpressionStatement(read)) throw new Error('missing value');
  const selected = framedCapturedValues(
    { value: read.expression, keys: ['label'] },
    read.expression,
  );
  return [
    ...new Set(
      selected.filter((each) => each.keys.length === 0).map((each) => each.value.getText()),
    ),
  ].toSorted((left, right) => left.localeCompare(right));
}
