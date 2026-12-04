import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { replacesProcessEnvironment } from '../src/compiler/environment-process-replacements.ts';
import { environmentProcessSource } from '../src/compiler/environment-process-source.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('process environment sources at ordinary application reads', () => {
  it.each([
    ["import runtime = require('node:process'); runtime.env;", 'environment'],
    ["import runtime = require('process'); runtime;", 'process'],
    ["import type runtime = require('node:process'); runtime.env;", undefined],
    ["import runtime = require('other'); runtime.env;", undefined],
    [
      "import runtime = require('node:process'); const get=(runtime)=>runtime.env;get({});",
      undefined,
    ],
    [
      "const options={};options.settings=process.env;Reflect.get(options,'settings');",
      'environment',
    ],
    ["const options={};options.settings=process.env;Reflect.get(options,'other');", undefined],
    [
      "const options={};options.settings=process.env;Reflect.get(options,flag?'settings':'other');",
      'environment',
    ],
  ] as const)('reads %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'source.ts', code);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(environmentProcessSource(last.expression)).toBe(expected);
  });
});

describe('uncertain argument positions in environment write analysis', () => {
  it.each([
    ['Object.assign(...args);', true],
    ['Object.defineProperties(...args);', true],
    ['Object.defineProperty(...args);', true],
    ['Reflect.set(...args);', true],
    ["Reflect.set({},'env',{},...args);", true],
    ["Reflect.set({},'other',{},...args);", false],
    ['Object.assign({},...args);', false],
    ["Object.defineProperty({},'env',...args);", false],
    ['function args(){return [...entries]}Reflect.set(...args());', true],
    ["function args(){return [context,'env',{}, ,]}Reflect.set(...args());", true],
    ["function args(){return flag?[context,'env',{}]:tuple}Reflect.set(...args());", true],
    ["const target={};function args(){return [target,'other',{}]}Reflect.set(...args());", false],
    ["function args(){return [process,'env',{}]}Reflect.set(...args());", true],
  ] as const)('checks %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'settings.ts', code);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(replacesProcessEnvironment(last.expression)).toBe(expected);
  });
});
