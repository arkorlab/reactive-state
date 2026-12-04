import { isExpressionStatement, isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

describe('imported mapper values retained after a fill', () => {
  it.each([
    [
      'await [0].map(function () { return this.value }, {value:Promise.resolve(original)}).fill({},-1).at(0)',
      false,
    ],
    [
      'await [0,1].map(function () { return this.value }, {value:Promise.resolve(original)}).fill({},-1).at(0)',
      true,
    ],
    [
      'await [0,1].map(function () { return this.value }, {value:Promise.resolve(original)}).fill({},-1).at(1)',
      false,
    ],
    [
      'await [0,1].map(function () { return this.value }, {value:Promise.resolve(original)}).fill({},0,-1).at(0)',
      false,
    ],
    [
      'await [0,1].map(function () { return this.value }, {value:Promise.resolve(original)}).fill({},0,-1).at(1)',
      true,
    ],
    [
      'await [0].map(function () { return this.value }, {value:Promise.resolve(original)}).fill({},-8).at(0)',
      false,
    ],
    [
      'await [0].map(function () { return this.value }, {value:Promise.resolve(original)}).fill({},start).at(0)',
      true,
    ],
    [
      'await [0].map(function () { return this.value }, {value: Promise.resolve(original)}).fill(...[{},1]).at(0)',
      true,
    ],
    [
      'await [0].map(function () { return this.value }, {value: Promise.resolve(original)}).fill(...[{},0,1]).at(0)',
      false,
    ],
    [
      'const input=[0]; input.length=0; await input.map(function () { return this.value }, {value: Promise.resolve(original)}).fill({},1).at(0)',
      false,
    ],
    [
      'const input=[0]; await input.map(function () { return this.value }, {value: Promise.resolve(original)}).fill({},1).at(0)',
      true,
    ],
    ['await [original].map(v => Promise.resolve(v)).fill({}, 1).at(0)', true],
    [
      'await [0].map(function () { return this.row }, {row: Promise.resolve(original)}).fill({}, 1).at(0)',
      true,
    ],
    [
      '(await [0].map(function () { return this.row }, {row: Promise.resolve({item:original})}).fill({}, 1).at(0)).item',
      true,
    ],
    [
      '(await [0].map(function () { return this.row }, {row: Promise.resolve({item:original})}).fill({}, 1).at(0)).other',
      false,
    ],
    [
      'await [0].map(function () { return this.row }, {row: Promise.resolve(original)}).fill({}).at(0)',
      false,
    ],
    [
      'await [0].map(function () { return this.row }, {row: Promise.resolve(original)}).fill({}, 0, 1).at(0)',
      false,
    ],
    [
      'await [,].map(function () { return this.row }, {row: Promise.resolve(original)}).fill({}, 1).at(0)',
      false,
    ],
  ] as const)('follows mapper results in %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'render.ts',
      `import { original } from './data'; async function read() { ${code}; }`,
    );
    const fn = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const result = fn.body?.statements.at(-1);
    assert(result !== undefined && isExpressionStatement(result));

    expect(
      heldByValue(result.expression, []).some(({ imported }) => imported.name === 'original'),
    ).toBe(expected);
  });
});
