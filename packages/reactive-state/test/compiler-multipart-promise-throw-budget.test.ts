import { isCallExpression, type CallExpression, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { possiblePromiseThrows } from '../src/compiler/multipart-promise-throws.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** Inspect the rejection handler without running either branch of the fixture. */
function inspect(code: string): readonly string[] | undefined {
  using api = openTypeScript();
  using parsed = parseModule(api, 'peer-limit.ts', code);
  let target: CallExpression | undefined;
  const visit = (node: Node): void => {
    if (isCallExpression(node) && node.getText(parsed.sourceFile).startsWith('p.catch('))
      target = node;
    node.forEachChild(visit);
  };
  visit(parsed.sourceFile);
  if (target === undefined) throw new Error('missing rejection handler');
  const possible = possiblePromiseThrows(target);
  return possible?.map((value) => value.getText(parsed.sourceFile));
}

const BUDGET_TEST_TIMEOUT_MS = 20_000;

describe('possible Promise throw budget', () => {
  it(
    'fails closed when a rejection receiver exceeds the possible input budget',
    () => {
      let tail = "Promise.reject('fixed')";
      for (let index = 0; index < 11; index += 1) tail = `false ? (${tail}) : (${tail})`;
      const code = `const p = true ? Promise.reject(new FormData()) : (${tail}); const output=p.catch((value:unknown)=>{throw value});`;

      expect(inspect(code)).toBeUndefined();
    },
    BUDGET_TEST_TIMEOUT_MS,
  );

  it('keeps a short rejection receiver visible without exhausting the budget', () => {
    const code =
      'const p=Promise.reject(new FormData()); const output=p.catch((value:unknown)=>{throw value});';

    expect(inspect(code)).toContain('new FormData()');
  });
});
