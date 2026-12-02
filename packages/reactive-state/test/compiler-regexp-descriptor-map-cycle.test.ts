import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { descriptorMapInputs } from '../src/compiler/render-regexp-descriptor-map.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('regexp descriptor map source', () => {
  it('finds the original pattern through cyclic descriptor map aliases', () => {
    const source =
      'let a = Object.getOwnPropertyDescriptors(/sample/), b = a; a = b; a.constructor;';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(
      descriptorMapInputs(statement.expression)?.map((value) => value.getText()),
    ).toStrictEqual(['/sample/']);
  });
});
