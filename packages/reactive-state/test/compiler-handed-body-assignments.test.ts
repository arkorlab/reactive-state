import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { keptHandedBodies } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A stream taken from a response's body by an assignment keeps that response as its owner. */
describe('body owners of a stream assigned from a pattern', () => {
  it.each([
    {
      name: 'a destructuring assignment of the body',
      setup: 'let stream; ({ body: stream } = other); new Response(stream);',
      held: ['other'],
    },
    {
      name: 'a destructuring assignment of the body into a request',
      setup:
        'let stream; ({ body: stream } = other); new Request(input, { method: "POST", body: stream });',
      held: ['other', 'input'],
    },
    {
      name: 'a plain assignment of the body',
      setup: 'let stream; stream = other.body; new Response(stream);',
      held: ['other'],
    },
    {
      name: 'a destructuring assignment of another member',
      setup: 'let stream; ({ statusText: stream } = other); new Response(stream);',
      held: [],
    },
  ])('retains $name', ({ setup, held }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'handoff.ts',
      [
        'const input = new Request("https://example.test/", { method: "POST", body: "input" });',
        'const other = new Response("other");',
        setup,
      ].join('\n'),
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    const owners = keptHandedBodies(last.expression).map((node) => node.getText());

    expect(new Set(owners)).toStrictEqual(new Set(held));
  });
});
