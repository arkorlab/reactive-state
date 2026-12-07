import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const POPULATED = "class Base extends Response { make() { return new Response('populated'); } }";

/** A clone that delegates to a method of its base class through `super` answers what that method answers. */
describe('a source clone that delegates to a base class method through super', () => {
  it.each([
    {
      name: 'a base helper that makes a populated response',
      made: `new (class Local extends (${POPULATED}) { clone() { return super.make(); } })().clone()`,
      consumes: true,
    },
    {
      name: 'a base helper the subclass also overrides with one that makes no body',
      made: `new (class Local extends (${POPULATED}) { make() { return new Response(null); } clone() { return super.make(); } })().clone()`,
      consumes: true,
    },
    {
      name: 'a base clone that makes a populated response',
      made: "new (class Local extends (class Base extends Response { clone() { return new Response('copy'); } }) { clone() { return super.clone(); } })().clone()",
      consumes: true,
    },
    {
      name: 'a base identity helper given a populated response',
      made: "new (class Local extends (class Base extends Response { keep(value: Response) { return value; } }) { clone() { return super.keep(new Response('payload')); } })().clone()",
      consumes: true,
    },
    {
      name: 'a base helper reached through an element access',
      made: `new (class Local extends (${POPULATED}) { clone() { return super['make'](); } })().clone()`,
      consumes: true,
    },
    {
      name: 'a base helper that makes a response without a body',
      made: 'new (class Local extends (class Base extends Response { make() { return new Response(null); } }) { clone() { return super.make(); } })().clone()',
      consumes: false,
    },
    {
      name: 'a clone that answers the native clone of a response without a body',
      made: 'new (class Local extends Response { clone() { return super.clone(); } })().clone()',
      consumes: false,
    },
    {
      name: 'a clone that calls its own overriding helper, which makes no body',
      made: `new (class Local extends (${POPULATED}) { make() { return new Response(null); } clone() { return this.make(); } })().clone()`,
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
