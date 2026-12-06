import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A constructor that assigns the selected member replaces the field or method declared for it. */
describe('selecting a body consumer a constructor installs on the instance', () => {
  it.each([
    {
      name: 'a quiet field the constructor replaces with the native consumer',
      made: "new (class extends Response { text = () => Promise.resolve('cached'); constructor() { super('payload'); this.text = Response.prototype.text; } })()",
      consumes: true,
    },
    {
      name: 'a quiet field the constructor replaces through a member it does not name',
      made: "new (class extends Response { text = () => Promise.resolve('cached'); constructor(name: string) { super('payload'); this[name] = Response.prototype.text; } })('text')",
      consumes: true,
    },
    {
      name: 'a quiet method the constructor replaces through an assigned literal',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor() { super('payload'); Object.assign(this, { text: Response.prototype.text }); } })()",
      consumes: true,
    },
    {
      name: 'a quiet method the constructor may replace through assigned options',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor(options: object) { super('payload'); Object.assign(this, options); } })({})",
      consumes: true,
    },
    {
      name: 'a quiet method the constructor may replace through an assigned spread',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor(extra: object) { super('payload'); Object.assign(this, { ...extra }); } })({})",
      consumes: true,
    },
    {
      name: 'a quiet method and a constant literal that names the member the constructor assigns',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor() { super('payload'); const members = { text: Response.prototype.text }; Object.assign(this, members); } })()",
      consumes: true,
    },
    {
      name: 'a quiet method and a constant literal that spreads what it may carry',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor(extra: object) { super('payload'); const members = { ...extra }; Object.assign(this, members); } })({})",
      consumes: true,
    },
    {
      name: 'a quiet method and a variable that is no constant',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor() { super('payload'); let members = { label: 'audit' }; Object.assign(this, members); } })()",
      consumes: true,
    },
    {
      name: 'a quiet method and a constant literal that names another member',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor() { super('payload'); const metadata = { cached: true }; Object.assign(this, metadata); } })()",
      consumes: false,
    },
    {
      name: 'a quiet field and a chain of constants that ends at a literal of another member',
      made: "new (class extends Response { text = () => Promise.resolve('cached'); constructor() { super('payload'); const metadata = { cached: true }; const alias = metadata; Object.assign(this, alias); } })()",
      consumes: false,
    },
    {
      name: 'a quiet method the constructor leaves alone while it assigns another member',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor() { super('payload'); Object.assign(this, { label: 'audit' }); } })()",
      consumes: false,
    },
    {
      name: 'a quiet method and an assignment into another object',
      made: "new (class extends Response { text() { return Promise.resolve('cached'); } constructor(options: object) { super('payload'); Object.assign(options, { text: Response.prototype.text }); } })({})",
      consumes: false,
    },
    {
      name: 'a quiet field the constructor leaves alone while it sets another member',
      made: "new (class extends Response { text = () => Promise.resolve('cached'); label = ''; constructor() { super('payload'); this.label = 'audit'; } })()",
      consumes: false,
    },
    {
      name: 'a quiet field and a constructor that assigns nothing',
      made: "new (class extends Response { text = () => Promise.resolve('cached'); constructor() { super('payload'); } })()",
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
