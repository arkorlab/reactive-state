import { isCallExpression, isExpressionStatement, type SourceFile } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { importedCallableSourcesBounded } from '../src/compiler/cross-write-returns.ts';
import { nativeImportedReturns } from '../src/compiler/native-imported-returns.ts';
import { nativeJsonSelectedHolders } from '../src/compiler/native-json-selected-holders.ts';
import { rememberPrototypeLending } from '../src/compiler/native-prototype-lending.ts';
import { lentReadHolders } from '../src/compiler/native-prototype-reads.ts';
import { nativeSourceFunctionPrototype } from '../src/compiler/native-source-function-prototype.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native imported returns and source prototype selections', () => {
  it.each([
    ["import { factory } from './factory'; factory()", true],
    ['function factory() { return 1; } factory()', false],
    ['Math.abs(1)', false],
  ] as const)('retains unresolved imports in %s', (code, unresolved) => {
    using api = openTypeScript();
    using module = parseModule(api, 'caller.ts', code);
    const last = module.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeImportedReturns(last.expression, [], undefined)).toStrictEqual(
      unresolved ? undefined : [],
    );
  });

  it.each([
    [31, false],
    [32, false],
    [33, true],
  ] as const)('counts distinct import selections in a %i-file cycle', (count, overflow) => {
    using api = openTypeScript();
    using leases = new DisposableStack();
    const files = new Map<string, SourceFile>();
    for (let index = 0; index < count; index += 1) {
      const file = `part${String(index)}.ts`;
      const next = `part${String((index + 1) % count)}.ts`;
      files.set(
        file,
        leases.use(parseModule(api, file, `export { read } from '${next}';`)).sourceFile,
      );
    }
    const reading = {
      parse: (name: string) => {
        const file = files.get(name);
        assert(file !== undefined);
        return file;
      },
      targetOf: (name: string) => name,
      commits: () => false,
    };

    expect(
      importedCallableSourcesBounded(
        { imported: { name: 'read', specifier: 'part0.ts' }, path: [] },
        'main.ts',
        reading,
      ).overflow,
    ).toBe(overflow);
  });

  it.each([
    ["JSON.parse('{}')", ['toString'], ['Object.prototype']],
    ["JSON.parse('{}')", ['constructor'], ['Object.prototype']],
    ["JSON.parse('{}')", ['userKey'], ['Object.prototype']],
    ["JSON.parse('[]')", ['map'], ['literal:Array', 'Object.prototype']],
    [
      "JSON.parse('[]')",
      ['map', 'name'],
      ['literal:Number', 'literal:String', 'literal:Boolean', 'literal:Array', 'Object.prototype'],
    ],
    [
      "JSON.parse('{}')",
      ['constructor', 'prototype'],
      ['literal:Number', 'literal:String', 'literal:Boolean', 'literal:Array', 'Object.prototype'],
    ],
    [`JSON.parse('{"word":"abc"}')`, ['word', 'length'], ['literal:Number', 'Object.prototype']],
    [
      `JSON.parse('{"word":"abc"}')`,
      ['word', 'toUpperCase'],
      ['literal:String', 'Object.prototype'],
    ],
    ["JSON.parse('null')", ['toString'], []],
    [
      `JSON.parse('{"child":{"value":1}}')`,
      ['child', 'value'],
      ['literal:Number', 'Object.prototype'],
    ],
    [`JSON.parse('{"child":null}')`, ['child', 'value'], []],
  ] as const)('projects %s with %s', (code, keys, holders) => {
    using api = openTypeScript();
    using module = parseModule(api, 'json.ts', code);
    const last = module.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(nativeJsonSelectedHolders(last.expression, keys)).toStrictEqual(holders);
  });

  it.each([
    ['class Local { method() {} } Local', true],
    ['class Local { static method() {} } Local', true],
    ['class Local { static { Object.setPrototypeOf(this, null); } } Local', false],
    ['class Local extends Array {} Local', false],
  ] as const)('classifies the original class prototype in %s', (code, expected) => {
    using api = openTypeScript();
    using module = parseModule(api, 'class.ts', code);
    const last = module.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(nativeSourceFunctionPrototype(last.expression, last.expression)).toBe(expected);
  });

  it.each([
    ['const { child: { x } } = { child: { x: 1 } };', false],
    ['const { child: { x } } = { child: {} };', true],
    ['const { child: { x } } = opaque;', true],
    ['const { child: { x } } = { child: { x: 1, ...extra } };', false],
    ['const { child: { x } } = { child: { x: 1 }, ...extra };', true],
  ] as const)('reads the concrete nested binding receiver in %s', (code, borrowed) => {
    using api = openTypeScript();
    using writer = parseModule(
      api,
      'writer.ts',
      "import { shared } from 'state.ts'; Object.prototype.x = shared;",
    );
    using state = parseModule(api, 'state.ts', 'export const shared = {};');
    using reader = parseModule(api, 'reader.ts', code);
    const files = new Map([
      ['reader.ts', reader.sourceFile],
      ['state.ts', state.sourceFile],
      ['writer.ts', writer.sourceFile],
    ]);
    const reading = {
      parse: (name: string) => {
        const file = files.get(name);
        assert(file !== undefined);
        return file;
      },
      targetOf: (name: string) => name,
      commits: () => false,
    };
    rememberPrototypeLending(files.keys(), reading.parse);

    expect(lentReadHolders('reader.ts', reading).includes('state.ts')).toBe(borrowed);
  });
});
