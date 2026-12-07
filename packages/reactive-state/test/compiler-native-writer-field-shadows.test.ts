import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeWriterFactory } from '../src/compiler/native-writer-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const NATIVE = 'WritableStream.prototype.getWriter';

/** The member an instance answers is its own field if it has one, whatever a class or a base declares of the name. */
describe('stream subclasses whose writer member is shadowed by an instance field', () => {
  it.each([
    {
      name: 'a native field over a base method that answers a writer of another stream',
      source: `class Base extends WritableStream { getWriter() { return new WritableStream().getWriter(); } } class Live extends Base { getWriter = ${NATIVE}; } new Live().getWriter();`,
      native: true,
    },
    {
      name: 'a native field over a base field that answers another value',
      source: `class Base extends WritableStream { getWriter = () => other(); } class Live extends Base { getWriter = ${NATIVE}; } new Live().getWriter();`,
      native: true,
    },
    {
      name: 'a base native field under a derived method that answers another value',
      source: `class Base extends WritableStream { getWriter = ${NATIVE}; } class Live extends Base { getWriter() { return other(); } } new Live().getWriter();`,
      native: true,
    },
    {
      name: 'a field that answers another value over a base method',
      source:
        'class Base extends WritableStream { getWriter() { return new WritableStream().getWriter(); } } class Live extends Base { getWriter = () => other(); } new Live().getWriter();',
      native: false,
    },
    {
      name: 'a derived field that answers another value over a base native field',
      source: `class Base extends WritableStream { getWriter = ${NATIVE}; } class Live extends Base { getWriter = () => other(); } new Live().getWriter();`,
      native: false,
    },
    {
      name: 'a native field followed by a field the code does not name',
      source: `class Base extends WritableStream { getWriter() { return other(); } } class Live extends Base { getWriter = ${NATIVE}; [key] = 1; } new Live().getWriter();`,
      native: false,
    },
    {
      name: 'a base method and no field',
      source:
        'class Base extends WritableStream { getWriter() { return new WritableStream().getWriter(); } } class Live extends Base {} new Live().getWriter();',
      native: false,
    },
  ])('tracks the writable member from $name', ({ source, native }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'writer.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeWriterFactory(last.expression.expression, 'write')).toBe(native);
  });
});
