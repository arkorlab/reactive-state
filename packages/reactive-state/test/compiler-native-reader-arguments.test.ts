import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { readsReachingKey } from '../src/compiler/native-prototype-write-calls.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('applied arguments of a native key reader', () => {
  it.each([
    {
      what: 'an inline tuple',
      call: 'Reflect.get.apply(null, [{ name: 1 }, "name"])',
      unknown: false,
    },
    {
      what: 'an inline tuple with a trailing spread',
      call: 'Reflect.apply(Reflect.get, null, [{ name: 1 }, "name", ...extra])',
      unknown: false,
    },
    { what: 'a local tuple in .apply', call: 'Reflect.get.apply(null, args)', unknown: false },
    {
      what: 'a local tuple in Reflect.apply',
      call: 'Reflect.apply(Reflect.get, null, args)',
      unknown: false,
    },
    {
      what: 'a direct update',
      call: 'Reflect.get.apply(null, args)',
      before: 'args[1] = "length";',
      unknown: true,
    },
    {
      what: 'an update through a local alias',
      call: 'Reflect.apply(Reflect.get, null, args)',
      before: 'const view = args; view[1] = "length";',
      unknown: true,
    },
    {
      what: 'an update in a helper',
      call: 'Reflect.get.apply(null, args)',
      before: 'function change(items: unknown[]) { items[1] = "length"; } change(args);',
      unknown: true,
    },
    {
      what: 'an update in another call argument',
      call: 'Reflect.apply(Reflect.get, (args[1] = "length", null), args)',
      unknown: true,
    },
  ])('tracks whether the key is fixed with $what', ({ call, before = '', unknown }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'applied-key.ts',
      `const extra: object[] = []; const args = [{ name: 1, length: 2 }, "name"]; ${before} ${call};`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(readsReachingKey(statement.expression)).toBe(unknown);
  });
});
