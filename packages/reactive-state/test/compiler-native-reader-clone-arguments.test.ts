import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A clone that hands a response to a helper of its class answers what the helper returns of it. */
describe('a source clone that delegates to a helper answering its own argument', () => {
  it.each([
    {
      name: 'an identity helper given a populated response',
      made: "new (class extends Response { clone() { return this.keep(new Response('payload')); } keep(value: Response) { return value; } })().clone()",
      consumes: true,
    },
    {
      name: 'a helper that counts the clones before answering its argument',
      made: "new (class extends Response { made = 0; clone() { return this.audit(new Response('payload')); } audit(value: Response) { this.made += 1; return value; } })().clone()",
      consumes: true,
    },
    {
      name: 'a private identity helper given a populated response',
      made: "new (class extends Response { clone() { return this.#keep(new Response('payload')); } #keep(value: Response) { return value; } })().clone()",
      consumes: true,
    },
    {
      name: 'a helper that answers the second of two arguments, a populated response',
      made: "new (class extends Response { clone() { return this.second(new Response(null), new Response('payload')); } second(first: Response, value: Response) { return value; } })().clone()",
      consumes: true,
    },
    {
      name: 'a source object whose clone passes a populated response through a helper',
      made: "({ clone() { return this.keep(new Response('payload')); }, keep(value: Response) { return value; } }).clone()",
      consumes: true,
    },
    {
      name: 'an identity helper given a response without a body',
      made: 'new (class extends Response { clone() { return this.keep(new Response(null)); } keep(value: Response) { return value; } })().clone()',
      consumes: false,
    },
    {
      name: 'a helper that answers the second of two arguments, a response without a body',
      made: "new (class extends Response { clone() { return this.second(new Response('payload'), new Response(null)); } second(first: Response, value: Response) { return value; } })().clone()",
      consumes: false,
    },
  ])('checks a selected receiver made with $name', ({ made, consumes }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'body.ts',
      `const owner = ${made}; const alias = owner; alias.text();`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    assert(isPropertyAccessExpression(call.expression));

    expect(changesKept('text', call, call.expression.expression)).toBe(consumes);
  });
});
