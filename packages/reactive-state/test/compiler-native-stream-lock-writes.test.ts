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
