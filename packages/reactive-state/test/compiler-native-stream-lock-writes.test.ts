import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeStreamLockWrites } from '../src/compiler/native-stream-lock-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('stream locks through bound reflected constructors', () => {
  const bound = 'const construct = Reflect.construct.bind(Reflect, ReadableStreamDefaultReader);';

  it.each([
    {
      what: 'selects the direct bound call stream',
      source: `${bound} construct([stream, spare]);`,
      held: ['stream'],
    },
    {
      what: 'keeps the list from an aliased bound call',
      source: `${bound} const run = construct; run([stream, spare]);`,
      held: ['stream'],
    },
    {
      what: 'follows successive constant aliases',
      source: `${bound} const run = construct; const read = run; read([stream]);`,
      held: ['stream'],
    },
    {
      what: 'keeps a captured list ahead of a supplied one',
      source: `const construct = Reflect.construct.bind(Reflect, WritableStreamDefaultWriter, [stream]);
        const run = construct; run([spare]);`,
      held: ['stream'],
    },
    {
      what: 'does not follow a reassigned alias as native',
      source: `${bound} let run = construct; run = other; run([stream]);`,
      held: [],
    },
    {
      what: 'captures the replacement callback when the write precedes the alias',
      source: `let construct = Reflect.construct.bind(Reflect, ReadableStreamDefaultReader);
        construct = () => null; const invoke = construct; invoke([stream]);`,
      held: [],
    },
    {
      what: 'keeps the captured native callback when its original binding changes later',
      source: `let construct = Reflect.construct.bind(Reflect, ReadableStreamDefaultReader);
        const invoke = construct; construct = () => null; invoke([stream]);`,
      held: ['stream'],
    },
    {
      what: 'retains a constructor that may survive a conditional replacement',
      source: `let construct = Reflect.construct.bind(Reflect, ReadableStreamDefaultReader);
        if (flag) construct = () => null; const invoke = construct; invoke([stream]);`,
      held: ['stream'],
    },
    {
      what: 'uses a native callback installed before capture',
      source: `let construct = () => null; construct = Reflect.construct.bind(Reflect, WritableStreamDefaultWriter);
        const invoke = construct; invoke([stream]);`,
      held: ['stream'],
    },
    {
      what: 'keeps the replacement reader constructor out of a new expression',
      source: `let Reader = ReadableStreamDefaultReader.bind(null, stream);
        Reader = class {}; const Local = Reader; new Local();`,
      held: [],
    },
    {
      what: 'retains both possible captured native streams',
      source: `let construct = Reflect.construct.bind(Reflect, ReadableStreamDefaultReader, [first]);
        if (flag) construct = Reflect.construct.bind(Reflect, WritableStreamDefaultWriter, [second]);
        const invoke = construct; invoke();`,
      held: ['first', 'second'],
    },
    {
      what: 'keeps the first argument captured by nested constructor bindings',
      source: `const Reader = ReadableStreamDefaultReader.bind(null, stream);
        const Local = Reader.bind(null, spare); new Local(other);`,
      held: ['stream'],
    },
    {
      what: 'requires the reflected construction to receive its argument list',
      source: `const Reader = ReadableStreamDefaultReader.bind(null, stream);
        Reflect.construct(Reader);`,
      held: [],
    },
    {
      what: 'keeps an unrelated bound callable separate',
      source: `const mock = { construct() {} };
        const construct = mock.construct.bind(mock, ReadableStreamDefaultReader);
        const run = construct; run([stream]);`,
      held: [],
    },
  ])('$what', ({ source, held }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'stream-lock-construction.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(nativeStreamLockWrites(last.expression).map((value) => value.getText())).toStrictEqual(
      held,
    );
  });
});
