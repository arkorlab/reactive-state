import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isObjectBindingPattern,
  isReturnStatement,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { decodeReadOf, inertObject, prototypeDecode } from '../src/compiler/decode-reads.ts';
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
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const returned = fn.body?.statements.at(-1);
    assert(returned !== undefined && isReturnStatement(returned));
    assert(returned.expression !== undefined && isCallExpression(returned.expression));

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
    assert(statement !== undefined && isVariableStatement(statement));
    const binding = statement.declarationList.declarations[0]?.name;
    assert(binding !== undefined && isObjectBindingPattern(binding));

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

  it.each([
    { setup: 'const { decode: saved } = TextDecoder.prototype;', native: true },
    {
      setup: 'const prototype = TextDecoder.prototype; const { ["decode"]: saved } = prototype;',
      native: true,
    },
    { setup: 'let { decode: saved } = TextDecoder.prototype;', native: false },
    { setup: 'const { constructor: saved } = TextDecoder.prototype;', native: false },
  ])('checks decoder identity after $setup', ({ setup, native }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'decoder.ts', `${setup} const alias = saved; alias;`);
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read));

    expect(prototypeDecode(read.expression)).toBe(native);
  });

  it.each([
    { use: 'row.refresh();', isolated: false },
    { use: '(row["refresh"])();', isolated: false },
    { use: '(row as typeof row).refresh<number>();', isolated: false },
    { use: '(row.refresh<number>)();', isolated: false },
    { use: 'row.refresh?.();', isolated: false },
    { use: 'row.refresh`title`;', isolated: false },
    { use: '(row.refresh<number>)`title`;', isolated: false },
    { use: 'row.title = "published"; row["title"];', isolated: true },
    { use: 'const refresh = row.refresh; refresh();', isolated: true },
    { use: 'const refresh = row.refresh<number>; refresh();', isolated: true },
  ])('tracks whether $use hands off the record as a receiver', ({ use, isolated }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'record.ts',
      [
        'const row: { title: string; refresh?<T>(data?: unknown): void; decode?: unknown } = { title: "draft" };',
        'row.refresh = function <T>(this: { title: string } | undefined, _data?: unknown) {',
        '  if (this) this.title = "published";',
        '};',
        use,
        'row.decode;',
      ].join('\n'),
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));
    const read = decodeReadOf(last.expression);
    assert(read !== undefined);

    expect(inertObject(read)).toBe(isolated);
  });
});
