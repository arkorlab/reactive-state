import { isFunctionDeclaration } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { immediateBody } from '../src/compiler/immediate-body.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** These snippets are parsed for prefix classification and are never evaluated. */
function prefixOf(body: string): readonly string[] | undefined {
  using api = openTypeScript();
  using parsed = parseModule(api, 'callback.ts', `async function callback() { ${body} }`);
  const callback = parsed.sourceFile.statements[0];
  if (callback === undefined || !isFunctionDeclaration(callback) || callback.body === undefined) {
    throw new Error('Missing callback body');
  }
  return immediateBody(callback.body)?.map((node) => node.getText(parsed.sourceFile));
}

describe('the definite synchronous callback prefix', () => {
  it.each([
    'const value = await { get then() { return undefined; } }; after();',
    'before(); (await (prepare(), value), after());',
    'await (await value, 0); after();',
    'await { get then() { return undefined; } }; after();',
    'await +value; after();',
  ])('requires a proven primitive for the first awaited value: %s', (body) => {
    expect(prefixOf(body)).toBeUndefined();
  });

  it.each([
    { body: 'before(); const value = await 0; after();', prefix: ['before();', '0'] },
    { body: 'await (prepare(), 0); after();', prefix: ['prepare()', '0'] },
    { body: 'await (await undefined, after());', prefix: ['undefined'] },
    { body: 'await (void prepare()); after();', prefix: ['(void prepare())'] },
    { body: 'await -1; after();', prefix: ['-1'] },
    { body: 'const value = await +(1); after();', prefix: ['+(1)'] },
  ])('keeps the proven prefix of $body', ({ body, prefix }) => {
    expect(prefixOf(body)).toStrictEqual(prefix);
  });
});
