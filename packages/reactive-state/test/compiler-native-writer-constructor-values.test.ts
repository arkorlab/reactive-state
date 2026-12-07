import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeWriterFactory } from '../src/compiler/native-writer-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A constructor's value that never names the instance leaves the writer native, as a field's initializer does. */
describe('stream subclasses whose constructors set fields to values of their own', () => {
  it.each([
    {
      name: 'a collection',
      source:
        'class Local extends WritableStream { constructor() { super(); this.pending = new Set<string>(); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a map and an encoder',
      source:
        'class Local extends WritableStream { constructor() { super(); this.waiters = new Map(); this.encoder = new TextEncoder(); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a collection kept in a local first',
      source:
        'class Local extends WritableStream { constructor() { super(); const pending = new Set<string>(); this.pending = pending; } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a call that is not given the instance',
      source:
        'class Local extends WritableStream { constructor() { super(); this.label = makeLabel(); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a collection of a base class',
      source:
        'class Base extends WritableStream { constructor() { super(); this.pending = new Set<string>(); } } class Local extends Base {} new Local().getWriter();',
      native: true,
    },
    {
      name: 'a collection on the writable side of a transform',
      source:
        'class Local extends TransformStream { constructor() { super(); this.pending = new Set<string>(); } } new Local().writable.getWriter();',
      native: true,
    },
    {
      name: 'a collection that is handed the instance',
      source:
        'class Local extends WritableStream { constructor() { super(); this.pending = new Set([this]); } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a call that is handed the instance',
      source:
        'class Local extends WritableStream { constructor() { super(); this.registered = register(this); } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a local that is handed the instance',
      source:
        'class Local extends WritableStream { constructor() { super(); const pending = new Set([this]); this.pending = pending; } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a field of the factory name that a call without the instance sets',
      source:
        'class Local extends WritableStream { constructor() { super(); this.getWriter = makeFactory(); } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a writable of a transform that a call without the instance sets',
      source:
        'class Local extends TransformStream { constructor() { super(); this.writable = makeSink(); } } new Local().writable.getWriter();',
      native: false,
    },
  ])('tracks the writer factory with $name', ({ source, native }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'writer.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeWriterFactory(last.expression.expression, 'write')).toBe(native);
  });
});
