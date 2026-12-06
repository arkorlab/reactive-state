import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeWriterFactory } from '../src/compiler/native-writer-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A source-defined stream that hands on the base class's own writer is still a native writer factory. */
describe('stream subclasses whose writer member delegates to the base class', () => {
  it.each([
    {
      name: 'a method answering the base writer',
      source:
        'class Local extends WritableStream { getWriter() { return super.getWriter(); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a method answering the base writer after logging',
      source:
        'class Local extends WritableStream { getWriter() { audit(); return (super.getWriter()); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a getter answering the base writable side',
      source:
        'class Local extends TransformStream { get writable() { return super.writable; } } new Local().writable.getWriter();',
      native: true,
    },
    {
      name: 'a method answering a writer it makes',
      source:
        'class Local extends WritableStream { getWriter() { return custom(super.getWriter()); } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a method answering the base writer on one path and another value on the other',
      source:
        'class Local extends WritableStream { getWriter() { if (flag) return super.getWriter(); return {}; } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'an async method answering the base writer',
      source:
        'class Local extends WritableStream { async getWriter() { return super.getWriter(); } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a method answering another member of the base class',
      source:
        'class Local extends WritableStream { getWriter() { return super.abort(); } } new Local().getWriter();',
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
