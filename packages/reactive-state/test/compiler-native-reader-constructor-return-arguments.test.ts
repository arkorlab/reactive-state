import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const CACHED = "text() { return Promise.resolve('cached'); }";

/** A constructor that returns one of its parameters makes the argument of the construction the receiver. */
describe('a body owner a constructor returns in place of the instance it constructs', () => {
  it.each([
    {
      name: 'a populated response handed to a constructor that returns it, whose class overrides text',
      made: `new (class Wrapper extends Response { constructor(value: Response) { super(); return value; } ${CACHED} })(new Response('payload'))`,
      consumes: true,
    },
    {
      name: 'a populated response handed in as the second argument',
      made: `new (class Wrapper extends Response { constructor(label: string, value: Response) { super(); return value; } ${CACHED} })('label', new Response('payload'))`,
      consumes: true,
    },
    {
      name: 'a populated response a parameter default supplies',
      made: `new (class Wrapper extends Response { constructor(value = new Response('payload')) { super(); return value; } ${CACHED} })()`,
      consumes: true,
    },
    {
      name: 'a populated response handed through a constant alias of the parameter',
      made: `new (class Wrapper extends Response { constructor(value: Response) { super(); const kept = value; return kept; } ${CACHED} })(new Response('payload'))`,
      consumes: true,
    },
    {
      name: 'a populated response handed to a reflected construction',
      made: `Reflect.construct(class Wrapper extends Response { constructor(value: Response) { super(); return value; } ${CACHED} }, [new Response('payload')])`,
      consumes: true,
    },
    {
      name: 'a populated response handed to a constructor of a class that does not override text',
      made: "new (class Wrapper extends Response { constructor(value: Response) { super(); return value; } })(new Response('payload'))",
      consumes: true,
    },
    {
      name: 'a response without a body handed to a constructor that returns it',
      made: `new (class Wrapper extends Response { constructor(value: Response) { super(); return value; } ${CACHED} })(new Response(null))`,
      consumes: false,
    },
    {
      name: 'a constructor that returns the instance it constructs',
      made: `new (class Wrapper extends Response { constructor(value: Response) { super(); return this; } ${CACHED} })(new Response('payload'))`,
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
