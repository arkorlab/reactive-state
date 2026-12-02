import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeByobRead } from '../src/compiler/native-byob-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('source-known BYOB readers', () => {
  it.each([
    {
      what: 'an unchanged reader after an earlier read',
      setup: 'const reader = new ReadableStreamBYOBReader(stream); reader.read(view);',
      native: true,
    },
    {
      what: 'a byte stream and unchanged BYOB options',
      setup:
        'const options = { mode: "byob" };\nconst reader = new ReadableStream({ type: "bytes" }).getReader(options);',
      native: true,
    },
    {
      what: 'options whose mode was deleted',
      setup:
        'const options = { mode: "byob" }; delete options.mode;\nconst reader = new ReadableStream({ type: "bytes" }).getReader(options);',
      native: false,
    },
    {
      what: 'an own read method assigned through an alias',
      setup:
        'const reader = new ReadableStreamBYOBReader(stream); const alias = reader; alias.read = customRead;',
      native: false,
    },
  ])('classifies $what', ({ setup, native }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'reader.ts', `${setup}\nreader.read(view);`);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
      'Expected a call to read.',
    );

    expect(nativeByobRead(statement.expression.expression)).toBe(native);
  });
});
