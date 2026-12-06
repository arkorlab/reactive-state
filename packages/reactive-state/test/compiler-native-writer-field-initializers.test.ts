import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeWriterFactory } from '../src/compiler/native-writer-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A field's initializer runs with the stream as `this`; one that never names it leaves the writer native. */
describe('stream subclasses whose fields are initialized with values of their own', () => {
  it.each([
    {
      name: 'a private collection',
      source:
        'class Local extends WritableStream { #pending = new Set<string>(); } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a private map and a private encoder',
      source:
        'class Local extends WritableStream { #waiters = new Map(); #encoder = new TextEncoder(); } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a public collection',
      source:
        'class Local extends WritableStream { pending = new Set<string>(); } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a private collection of a base class',
      source:
        'class Base extends WritableStream { #pending = new Set<string>(); } class Local extends Base {} new Local().getWriter();',
      native: true,
    },
    {
      name: 'a static private collection',
      source:
        'class Local extends WritableStream { static #seen = new Set<string>(); } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a private collection on the writable side of a transform',
      source:
        'class Local extends TransformStream { #pending = new Set<string>(); } new Local().writable.getWriter();',
      native: true,
    },
    {
      name: 'a private literal',
      source: 'class Local extends WritableStream { #label = "audit"; } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a field that assigns the writer factory through this',
      source:
        'class Local extends WritableStream { touched = (this.getWriter = custom); } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a private field that assigns the writer factory through this',
      source:
        'class Local extends WritableStream { #touched = (this.getWriter = custom); } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a private field that hands this to a call',
      source:
        'class Local extends WritableStream { #registered = register(this); } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a field of the factory name that a call without this initializes',
      source:
        'class Local extends WritableStream { getWriter = makeFactory(); } new Local().getWriter();',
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
