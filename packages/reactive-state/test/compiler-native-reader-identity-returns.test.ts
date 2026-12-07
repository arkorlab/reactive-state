import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const BASE = "class extends Response { constructor() { super(); return new Response('base'); } }";

/** A derived constructor that returns `this` leaves the fields it initialized where `super` put them. */
describe('a quiet field on a response a base constructor replaced', () => {
  it.each([
    {
      name: 'no return statement',
      child: "text = () => Promise.resolve('ok'); constructor() { super(); }",
      consumes: false,
    },
    {
      name: 'a return of this',
      child: "text = () => Promise.resolve('ok'); constructor() { super(); return this; }",
      consumes: false,
    },
    {
      name: 'a bare return',
      child: "text = () => Promise.resolve('ok'); constructor() { super(); return; }",
      consumes: false,
    },
    {
      name: 'a replacement of the field before a return of this',
      child:
        "text = () => Promise.resolve('ok'); constructor() { super(); this.text = Response.prototype.text; return this; }",
      consumes: true,
    },
    {
      name: 'a return of another object',
      child:
        "text = () => Promise.resolve('ok'); constructor() { super(); return new Response('other'); }",
      consumes: true,
    },
  ])('checks a selected receiver made with $name', ({ child, consumes }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'body.ts',
      `const owner = new (class extends (${BASE}) { ${child} })(); const alias = owner; alias.text();`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    assert(isPropertyAccessExpression(call.expression));

    expect(changesKept('text', call, call.expression.expression)).toBe(consumes);
  });
});
