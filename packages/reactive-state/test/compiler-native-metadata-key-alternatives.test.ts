import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { literalNativeHolders } from '../src/compiler/native-literal-prototype.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native holders of a callable read at a finite set of keys', () => {
  it.each([
    ["(function(){})[flag ? 'length' : 'bind']", []],
    ["(function(){})[flag ? 'name' : 'call']", []],
    ["(() => 1)[flag ? 'length' : 'apply']", []],
    ["(class {})[flag ? 'length' : 'toString']", []],
    ["(function(){})[flag ? 'length' : 'name']", ['Number', 'String']],
    ["Reflect.get(function(){}, flag ? 'length' : 'bind')", []],
    ["Reflect.get(function(){}, flag ? 'name' : 'apply')", []],
    ["Reflect.get(function(){}, flag ? 'length' : 'name')", ['Number', 'String']],
    ["(function(){})['length']", ['Number']],
    ['(function(){}).name', ['String']],
    ["Reflect.get(function(){}, 'length')", ['Number']],
  ] as const)('claims the metadata holders of %s', (code, holders) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'metadata.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(new Set(literalNativeHolders(last.expression))).toStrictEqual(new Set(holders));
  });
});
