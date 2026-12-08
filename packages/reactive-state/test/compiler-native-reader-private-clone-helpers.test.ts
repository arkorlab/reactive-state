import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A clone that delegates to a private method of its class reaches the response that method makes. */
describe('a source clone that delegates to a private method', () => {
  it.each([
    {
      name: 'a private helper that makes a populated response',
      made: "new (class extends Response { #make(body) { return new Response(body); } clone() { return this.#make('populated'); } })(null).clone()",
      consumes: true,
    },
    {
      name: 'a chain of private helpers that ends in a populated response',
      made: "new (class extends Response { #second() { return new Response('second'); } #first() { return this.#second(); } clone() { return this.#first(); } })(null).clone()",
      consumes: true,
    },
    {
      name: 'a private helper that makes a response without a body',
      made: 'new (class extends Response { #make() { return new Response(null); } clone() { return this.#make(); } })().clone()',
      consumes: false,
    },
    {
      name: 'a public helper that makes a populated response',
      made: "new (class extends Response { make() { return new Response('populated'); } clone() { return this.make(); } })(null).clone()",
      consumes: true,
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
