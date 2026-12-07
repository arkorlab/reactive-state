import { type SourceFile, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { sourceCallableHolder } from '../src/compiler/native-source-callable.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A fixture's selection is written as its last statement. */
function lastValue(file: Pick<SourceFile, 'statements'>) {
  const statement = file.statements.at(-1);
  assert(statement !== undefined && isExpressionStatement(statement));
  return statement.expression;
}

describe('a source-written class selected through member keys', () => {
  it.each([
    { source: 'const Fn = class {}; Fn;', keys: [], callable: true },
    { source: 'const holder = { Fn: class {} }; holder;', keys: ['Fn'], callable: true },
    {
      source: 'const Base = class {}; const holder = { Fn: Base }; holder;',
      keys: ['Fn'],
      callable: true,
    },
    {
      source: 'class Base {} const holder = { Fn: Base }; holder;',
      keys: ['Fn'],
      callable: true,
    },
    {
      source: 'const holder = { inner: { Fn: class {} } }; holder;',
      keys: ['inner', 'Fn'],
      callable: true,
    },
    { source: 'const holder = { fn: () => 1 }; holder;', keys: ['fn'], callable: true },
    { source: 'const holder = { label: 1 }; holder;', keys: ['label'], callable: false },
    {
      source: 'const holder = { Fn: class { static label = 1; } }; holder;',
      keys: ['Fn', 'label'],
      callable: false,
    },
    {
      source: 'class Base {} const holder = { made: new Base() }; holder;',
      keys: ['made'],
      callable: false,
    },
  ])('classifies $source at $keys', ({ source, keys, callable }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'callable-classes.ts', source);

    expect(sourceCallableHolder(lastValue(parsed.sourceFile), keys)).toBe(callable);
  });
});
