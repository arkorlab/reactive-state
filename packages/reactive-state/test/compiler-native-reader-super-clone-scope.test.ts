import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const POPULATED = "make() { return new Response('populated'); }";
const BODYLESS = 'make() { return new Response(null); }';

/** `super.make()` reaches the nearest method above the class that writes it, and no override below it. */
describe('a source clone that delegates through super reads only the classes above its own', () => {
  it.each([
    {
      name: 'a base helper without a body that the subclass overrides with a populated one',
      made: `new (class Local extends (class Base extends Response { ${BODYLESS} }) { ${POPULATED} clone() { return super.make(); } })().clone()`,
      consumes: false,
    },
    {
      name: 'the nearer of two base helpers, which makes no body',
      made: `new (class Local extends (class Middle extends (class Base extends Response { ${POPULATED} }) { ${BODYLESS} }) { clone() { return super.make(); } })().clone()`,
      consumes: false,
    },
    {
      name: 'a clone of a base class that a derived class overrides the helper of',
      made: `new (class Leaf extends (class Local extends (class Base extends Response { ${BODYLESS} }) { clone() { return super.make(); } }) { ${POPULATED} })().clone()`,
      consumes: false,
    },
    {
      name: 'the nearer of two base helpers, which makes a populated response',
      made: `new (class Local extends (class Middle extends (class Base extends Response { ${BODYLESS} }) { ${POPULATED} }) { clone() { return super.make(); } })().clone()`,
      consumes: true,
    },
    {
      name: 'a base helper that is only declared further up the chain',
      made: `new (class Local extends (class Middle extends (class Base extends Response { ${POPULATED} }) { other() { return 1; } }) { ${BODYLESS} clone() { return super.make(); } })().clone()`,
      consumes: true,
    },
    {
      name: 'a clone that reaches the overriding helper through this',
      made: `new (class Local extends (class Base extends Response { ${BODYLESS} }) { ${POPULATED} clone() { return this.make(); } })().clone()`,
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
