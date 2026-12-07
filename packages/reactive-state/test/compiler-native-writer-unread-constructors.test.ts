import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeWriterFactory } from '../src/compiler/native-writer-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A constructor the compile cannot read as leaving the writer in place keeps it tracked; only a proof narrows. */
describe('stream subclasses whose constructors the compile does not read as keeping the writer', () => {
  it.each([
    {
      name: 'overload signatures before an implementation that only calls super',
      source:
        'class Local extends WritableStream { constructor(); constructor(sink: UnderlyingSink); constructor(sink?: UnderlyingSink) { super(sink); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'overload signatures before an implementation that sets a collection',
      source:
        'class Local extends WritableStream { constructor(); constructor(name: string); constructor(name?: string) { super(); this.pending = new Set<string>(); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'overload signatures on the writable side of a transform',
      source:
        'class Local extends TransformStream { constructor(); constructor(name: string); constructor(name?: string) { super(); } } new Local().writable.getWriter();',
      native: true,
    },
    {
      name: 'a constructor that installs the native factory',
      source:
        'class Local extends WritableStream { constructor() { super(); this.getWriter = WritableStream.prototype.getWriter; } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a constructor that installs a factory it names otherwise',
      source:
        'class Local extends WritableStream { constructor() { super(); this.getWriter = makeFactory(); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a constructor that installs a writable it names otherwise',
      source:
        'class Local extends TransformStream { constructor() { super(); this.writable = makeSink(); } } new Local().writable.getWriter();',
      native: true,
    },
    {
      name: 'a constructor that calls a function after super',
      source:
        'class Local extends WritableStream { constructor() { super(); log("created"); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a constructor that hands the instance to a call',
      source:
        'class Local extends WritableStream { constructor() { super(); register(this); } } new Local().getWriter();',
      native: true,
    },
    {
      name: 'a constructor that branches',
      source:
        'class Local extends WritableStream { constructor(flag: boolean) { super(); if (flag) { this.label = "audit"; } } } new Local(true).getWriter();',
      native: true,
    },
    {
      name: 'a constructor of a base class that returns another object',
      source:
        'class Base extends WritableStream { constructor() { super(); return { getWriter: custom }; } } class Local extends Base {} new Local().getWriter();',
      native: true,
    },
    {
      name: 'an ordinary constructor the compile reads, with a writer method of the subclass',
      source:
        'class Local extends WritableStream { constructor() { super(); this.pending = new Set<string>(); } getWriter() { return {}; } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'overload signatures, with a writer method of the subclass',
      source:
        'class Local extends WritableStream { constructor(); constructor(name: string); constructor(name?: string) { super(); } getWriter() { return {}; } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a transparent subclass with a writer method',
      source:
        'class Local extends WritableStream { getWriter() { return {}; } } new Local().getWriter();',
      native: false,
    },
    {
      name: 'a transform with a writable accessor that answers another stream',
      source:
        'class Local extends TransformStream { constructor() { super(); } get writable() { return custom; } } new Local().writable.getWriter();',
      native: false,
    },
    {
      name: 'a writer factory replaced on the instance after it is made',
      source:
        'class Local extends WritableStream { constructor() { super(); } } const owner = new Local(); owner.getWriter = custom; owner.getWriter();',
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
