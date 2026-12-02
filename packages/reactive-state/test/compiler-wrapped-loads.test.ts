import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { loadsComputedAt } from '../src/compiler/cross-computed-loads.ts';
import { loadsOf, loadsUnnamed } from '../src/compiler/imported-modules.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('literal module names in runtime loads', () => {
  it.each([
    ["import(('board' as const))", false, ['board']],
    ['import((name))', true, []],
    ["require(('board' as string))", false, []],
    ['require(name)', true, []],
  ] as const)('classifies %s', (source, computed, named) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'modules.ts', source);
    const file = parsed.sourceFile;
    const statement = file.statements[0];
    if (statement === undefined || !isExpressionStatement(statement)) throw new Error(source);
    const expression = statement.expression;
    if (!isCallExpression(expression)) throw new Error(source);

    expect(loadsComputedAt(expression, true)).toBe(computed);
    expect(loadsOf(file).map((each) => each.specifier)).toStrictEqual(named);
    expect(loadsUnnamed(file)).toBe(computed && source.startsWith('import'));
  });
});
