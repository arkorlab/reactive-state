import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changesKept } from '../src/compiler/native-body-writes.ts';
import { nativeWriterFactory } from '../src/compiler/native-writer-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A field or getter that may answer the native consumer on some path keeps the retained body tracked. */
describe('a native body consumer kept in a member behind a choice the code makes', () => {
  it.each([
    { name: 'a field', member: 'text = Response.prototype.text;', consumes: true },
    {
      name: 'a conditional field',
      member: "text = enabled ? Response.prototype.text : () => Promise.resolve('cached');",
      consumes: true,
    },
    {
      name: 'a conditional field whose native branch comes second',
      member: "text = enabled ? () => Promise.resolve('cached') : Response.prototype.text;",
      consumes: true,
    },
    {
      name: 'a nested conditional field',
      member:
        "text = a ? () => Promise.resolve('a') : b ? Response.prototype.text : () => Promise.resolve('b');",
      consumes: true,
    },
    {
      name: 'a field that falls back',
      member: 'text = cached ?? Response.prototype.text;',
      consumes: true,
    },
    {
      name: 'a conditional getter',
      member:
        "get text() { return enabled ? Response.prototype.text : () => Promise.resolve('cached'); }",
      consumes: true,
    },
    {
      name: 'a conditional field of two functions of its own',
      member: "text = enabled ? () => Promise.resolve('a') : () => Promise.resolve('b');",
      consumes: false,
    },
    {
      name: 'a conditional field of the native clone and a function of its own',
      member: "text = enabled ? Response.prototype.clone : () => Promise.resolve('cached');",
      consumes: false,
    },
    {
      name: 'a field of a function of its own',
      member: "text = () => Promise.resolve('cached');",
      consumes: false,
    },
  ])('reads $name', ({ member, consumes }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'body.ts',
      `const owner = new (class extends Response { ${member} })('payload'); const alias = owner; alias.text();`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    assert(isPropertyAccessExpression(call.expression));

    expect(changesKept('text', call, call.expression.expression)).toBe(consumes);
  });
});

/** The writer factory a stream subclass keeps is read through the same choices. */
describe('a native writer factory kept in a field behind a choice the code makes', () => {
  it.each([
    {
      name: 'a conditional field',
      member: 'getWriter = enabled ? WritableStream.prototype.getWriter : custom;',
      native: true,
    },
    {
      name: 'a conditional field of two functions of its own',
      member: 'getWriter = enabled ? first : second;',
      native: false,
    },
  ])('reads $name', ({ member, native }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'writer.ts',
      `class Local extends WritableStream { ${member} } new Local().getWriter();`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeWriterFactory(last.expression.expression, 'write')).toBe(native);
  });
});
