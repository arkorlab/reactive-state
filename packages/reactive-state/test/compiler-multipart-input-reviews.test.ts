import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { bodiesOf } from '../src/compiler/multipart-bodies.ts';
import { multipartMapperInputs } from '../src/compiler/multipart-mapper-inputs.ts';
import { startAnalysis } from '../src/compiler/multipart-readings.ts';
import { forwardedRejectionArguments } from '../src/compiler/multipart-rejection-arguments.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('multipart inputs through ordinary source mappers and options', () => {
  it.each([
    ['ordinary(callback)', []],
    ['[source].map(foreign)', undefined],
    ["import {f} from './values'; [source].flatMap(f)", undefined],
    ['[source].map(flag ? x=>x : foreign)', undefined],
    ['[source].map(...callbacks)', undefined],
    ['const args=[x=>x]; if(flag)args[0]=foreign; [source].map(...args)', undefined],
    [
      'const args=[x=>x]; if(flag)args[0]=foreign; Array.prototype.map.call([source],...args)',
      undefined,
    ],
    ['Reflect.apply(Array.prototype.map,[source],unknownArgs)', undefined],
    ['[].map(callback)', []],
    ['[source].map(x=>x)', ['source']],
    ['Array.prototype.map.call([source],x=>x)', ['source']],
    ['[{value:source}].map(x=>x.value)', ['source']],
  ] as const)('projects the mapper in %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'mapper.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    const inputs = multipartMapperInputs(last.expression);

    expect(
      inputs === undefined ? undefined : new Set(inputs.map((value) => value.getText())),
    ).toStrictEqual(expected === undefined ? undefined : new Set(expected));
  });

  it.each([
    ['const options={method:"POST"};options', [], false],
    ['const options={};options', [], false],
    ['const options={body:"fixed"};options', ['"fixed"'], true],
    ['const options={};options.body="fixed";options', ['"fixed"'], true],
    ['const options={};if(flag)options.body="fixed";options', ['"fixed"'], false],
    ['const options={method:"POST"};({body:new FormData(),...options})', ['new FormData()'], true],
    ['Object.assign({set body(item) {}},{body:new FormData()})', [], false],
    ['Object.assign=select;Object.assign({},{body:new FormData()})', [], false],
    ['Object.assign({},{["body"]:source})', ['source'], true],
    [
      'function options(){return new FormData()}Object.assign({},{body:options()})',
      ['options()'],
      true,
    ],
    ['Object.assign({},{body:"fixed"})', ['"fixed"'], true],
    ['Object.assign({body:new FormData()},{body:"fixed"})', ['"fixed"'], true],
    ['Object.assign({},{body:new FormData()})', ['new FormData()'], true],
    [
      'const source = flag ? new FormData() : "fixed"; Object.assign({},{body:source})',
      ['source'],
      true,
    ],
    ['({body:new FormData(),...Object.assign({},{body:"fixed"})})', ['"fixed"'], true],
    ['({body:new FormData(),...Object.assign({},{method:"POST"})})', ['new FormData()'], true],
  ] as const)('tracks the surviving body in %s', (code, bodies, overwrites) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'options.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));
    const reading = bodiesOf(last.expression, last, startAnalysis());

    expect(reading.bodies.map((value) => value.getText())).toStrictEqual(bodies);
    expect(reading.overwrites).toBe(overwrites);
  });

  it.each([
    [
      'function fail(input){const {packet:{body}={body:input}}={};return Promise.reject(body)}fail(source)',
      'input',
    ],
    [
      'function fail(input){const {packet:{body}={body:input}}={};return Promise.reject(body)}fail(source)',
      'source',
    ],
    [
      'function fail(input){const {packet:{body}={body:"fixed"}}={};return Promise.reject(body)}fail(source)',
      '"fixed"',
    ],
  ] as const)('selects one fallback or actual in %s for %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'rejection.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const candidates = forwardedRejectionArguments(last.expression);
    assert(candidates !== undefined);

    expect(candidates.filter((value) => value.getText() === expected)).toHaveLength(1);
  });
});
