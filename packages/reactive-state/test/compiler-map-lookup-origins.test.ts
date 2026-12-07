import { isCallExpression, isExpressionStatement, type SourceFile } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { framedMapResult } from '../src/compiler/framed-map-results.ts';
import { regexpMapSource } from '../src/compiler/render-regexp-map-source.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function lastCall(file: SourceFile) {
  const statement = file.statements.at(-1);
  assert(
    statement !== undefined &&
      isExpressionStatement(statement) &&
      isCallExpression(statement.expression),
  );
  return statement.expression;
}

describe('a native Map lookup', () => {
  it('distinguishes an unresolved source from proven plain data', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'map.ts', `unknown.get('state');`);

    expect(regexpMapSource(lastCall(parsed.sourceFile), () => false)).toBeUndefined();
  });

  it.each([
    {
      source: `const inner = new Map([['state', { title: 'known' }]]);`,
      plain: true,
    },
    {
      source: `const inner = new Map(entries); if (condition) inner.set('state', { title: 'known' });`,
      plain: false,
    },
  ])('preserves knowledge of the copied source ($plain)', ({ plain, source }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'copy.ts', `${source} new Map(inner).get('state');`);
    const result = framedMapResult(
      lastCall(parsed.sourceFile),
      { made: false, nativeCopies: true },
      new Set(),
      () => false,
    );

    expect(result === false).toBe(plain);
  });
});
