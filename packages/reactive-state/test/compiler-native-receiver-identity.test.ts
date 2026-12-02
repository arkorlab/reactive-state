import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isObjectBindingPattern,
  isReturnStatement,
  isVariableStatement,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { decodeReadOf, prototypeDecode } from '../src/compiler/decode-reads.ts';
import { framedOwnRegExpMethod } from '../src/compiler/framed-regexp-methods.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import { parseModule } from '../src/compiler/typescript.ts';

describe('native receiver identity', () => {
  it.each([
    ['RegExp("draft")', true],
    ['new RegExp(existing)', true],
    ['RegExp(existing, "g")', true],
    ['RegExp(existing)', false],
    ['RegExp(existing, undefined)', false],
  ])('recognizes an own method only on an independently made %s', (make, fresh) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'patterns.ts',
      [
        'function testPattern() {',
        '  const existing = /draft/;',
        `  const pattern = ${make};`,
        '  pattern.test = () => true;',
        '  return pattern.test("draft");',
        '}',
      ].join('\n'),
    );
    const [fn] = parsed.sourceFile.statements;
    const returned =
      fn !== undefined && isFunctionDeclaration(fn) ? fn.body?.statements.at(-1) : undefined;
    if (
      returned === undefined ||
      !isReturnStatement(returned) ||
      returned.expression === undefined ||
      !isCallExpression(returned.expression)
    ) {
      throw new Error('Expected a call of the pattern method.');
    }
    expect(framedOwnRegExpMethod(returned.expression)).toBe(fresh);
  });

  it('excludes written symbol keys from decoder property reads', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'decoder.ts',
      'const { [Symbol.iterator]: iterator, [key]: method } = decoder;',
    );
    const [statement] = parsed.sourceFile.statements;
    const binding =
      statement !== undefined && isVariableStatement(statement)
        ? statement.declarationList.declarations[0]?.name
        : undefined;
    if (binding === undefined || !isObjectBindingPattern(binding))
      throw new Error('Expected a written object binding pattern.');

    expect(binding.elements.map((each) => decodeReadOf(each)?.getText())).toStrictEqual([
      undefined,
      'decoder',
    ]);
  });

  it('follows decoder method identity only through a stable binding', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'decoder.ts',
      'const saved = TextDecoder.prototype.decode; let current = saved; current = replacement; saved; current;',
    );
    const reads = parsed.sourceFile.statements.filter((each) => isExpressionStatement(each));

    expect(reads.slice(-2).map((each) => prototypeDecode(each.expression))).toStrictEqual([
      true,
      false,
    ]);
  });
});
