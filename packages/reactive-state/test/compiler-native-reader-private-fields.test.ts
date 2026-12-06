import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A private field is the one its own class declares: a nested class's field of the same spelling is another. */
describe('a body consumer that answers from a private primitive field', () => {
  it.each([
    {
      name: 'a nested class that declares and writes its own field of the same name',
      made: "new (class extends Response { #message = 'fixed'; text() { const Inner = class { #message = 'x'; set(value) { this.#message = value; } }; return Promise.resolve(this.#message); } })('payload')",
      consumes: false,
    },
    {
      name: 'a nested class that writes the outer field it does not declare',
      made: "new (class extends Response { #message = 'fixed'; text() { const Inner = class { set(owner, value) { owner.#message = value; } }; return Promise.resolve(this.#message); } })('payload')",
      consumes: true,
    },
    {
      name: 'a nested class that declares the name but writes the outer field in its extends expression',
      made: "new (class extends Response { #message = 'fixed'; prime(value) { class Inner extends (this.#message = value, Object) { #message = 'x'; } return Inner; } text() { return Promise.resolve(this.#message); } })('payload')",
      consumes: true,
    },
    {
      name: 'a nested class that does not declare the name and writes the outer field in its extends expression',
      made: "new (class extends Response { #message = 'fixed'; prime(value) { class Inner extends (this.#message = value, Object) {} return Inner; } text() { return Promise.resolve(this.#message); } })('payload')",
      consumes: true,
    },
    {
      name: 'a method of the class that writes the field',
      made: "new (class extends Response { #message = 'fixed'; set(value) { this.#message = value; } text() { return Promise.resolve(this.#message); } })('payload')",
      consumes: true,
    },
    {
      name: 'a field no one writes',
      made: "new (class extends Response { #message = 'fixed'; text() { return Promise.resolve(this.#message); } })('payload')",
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
