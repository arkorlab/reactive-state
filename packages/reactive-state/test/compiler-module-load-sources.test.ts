import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import {
  callsRequire,
  loadsModules,
  requireSpecifier,
} from '../src/compiler/write-module-loads.ts';

/** These source forms are parsed to compare the original callable and the forwarded slots. */
describe('source-written CommonJS load forwarding', () => {
  it.each([
    { source: "require.call(null, 'node:path');", possible: true, specifier: "'node:path'" },
    {
      source: "Reflect.apply(require, null, ['node:path']);",
      possible: true,
      specifier: "'node:path'",
    },
    {
      source: "Reflect.apply(...[require, null, ['node:path']]);",
      possible: true,
      specifier: "'node:path'",
    },
    { source: 'Reflect.apply(...supplied);', possible: false, specifier: undefined },
    {
      source:
        "const supplied = [require, null, ['node:path']]; supplied[0] = another; Reflect.apply(...supplied);",
      possible: false,
      specifier: undefined,
    },
    {
      source: "Reflect.apply(choice ? require : another, null, ['node:path']);",
      possible: true,
      specifier: undefined,
    },
  ])('classifies $source', ({ source, possible, specifier }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'load.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    assert(isCallExpression(statement.expression));

    expect(callsRequire(statement.expression)).toBe(possible);
    expect(loadsModules(parsed.sourceFile)).toBe(possible);
    expect(requireSpecifier(statement.expression)?.getText()).toBe(specifier);
  });

  it.each([
    "const invoke = require.call; invoke(null, 'node:path');",
    "(0, require.call)(null, 'node:path');",
  ])('keeps a detached function method without a definite load specifier: %s', (source) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'load.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    assert(isCallExpression(statement.expression));

    expect(requireSpecifier(statement.expression)).toBeUndefined();
  });
});
