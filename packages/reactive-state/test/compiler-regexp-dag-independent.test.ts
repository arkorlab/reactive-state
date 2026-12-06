import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { descriptorMapInputs } from '../src/compiler/render-regexp-descriptor-map.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('regular expression descriptor map source graph', () => {
  it('keeps a shared pattern once and retains an independent pattern', () => {
    const code = `
      const shared = Object.getOwnPropertyDescriptors(/shared/);
      const left = shared;
      const right = shared;
      let chosen = left;
      if (condition) chosen = right;
      if (other) chosen = Object.getOwnPropertyDescriptors(/independent/);
      chosen.constructor;
    `;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    const result = descriptorMapInputs(statement.expression);
    const inputs = result?.map((source) => source.getText());

    expect(inputs?.toSorted((left, right) => left.localeCompare(right))).toStrictEqual([
      '/independent/',
      '/shared/',
    ]);
  });
});
