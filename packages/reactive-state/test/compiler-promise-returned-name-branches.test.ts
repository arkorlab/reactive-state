import { isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { formalBehind } from '../src/compiler/write-handed-origins.ts';
import { CALLEES } from './support/source-origin-callees.ts';

/** Shallow and deep origins of the one return of an exported async function whose conditions are inputs. */
function continuationOrigins(body: string): readonly [boolean, boolean] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'returned-name.ts',
    `export async function outer(original, flag, other) { ${body} }`,
  );
  const [fn] = parsed.sourceFile.statements;
  assert(fn !== undefined && isFunctionDeclaration(fn));
  const [answer] = answersOf(fn);
  assert(answer !== undefined);
  return [formalBehind(answer, false, CALLEES), formalBehind(answer, true, CALLEES)];
}

const TASK = 'const task=flag?Promise.resolve(1):';

describe('a source method returning a name that holds a conditional value', () => {
  it.each([
    [
      'a member written to a conditionally created object is kept',
      '{async then(){const result=flag?{item:{},kind:"a"}:{item:{},kind:"b"};result.item=original;return result}};return await task.then();',
      false,
      true,
    ],
    [
      'the same member write in a synchronous method is kept',
      '{then(){const result=flag?{item:{}}:{item:[]};result.item=original;return result}};return task.then();',
      false,
      true,
    ],
    [
      'a member written under a condition is kept',
      '{then(){const result=flag?{item:{}}:{item:[]};if(other)result.item=original;return result}};return task.then();',
      false,
      true,
    ],
    [
      'a conditionally created object without a write stays new',
      '{async then(){const result=flag?{item:{},kind:"a"}:{item:{},kind:"b"};return result}};return await task.then();',
      false,
      false,
    ],
    [
      'a member overwritten by a new value stays new',
      '{then(){const result=flag?{item:{}}:{item:[]};result.item={};return result}};return task.then();',
      false,
      false,
    ],
    [
      'an unconditionally created object keeps its written member',
      '{async then(){const result={item:{},kind:"a"};result.item=original;return result}};return await task.then();',
      false,
      true,
    ],
    [
      'a name holding a captured branch and the formal keeps both',
      '{then(value){const picked=flag?original:value;return picked}};return task.then({});',
      true,
      true,
    ],
    [
      'a name holding a captured branch is that branch',
      '{then(){const picked=flag?original:{};return picked}};return task.then();',
      true,
      true,
    ],
  ])('%s', (_name, source, shallow, deep) => {
    expect(continuationOrigins(`${TASK}${source}`)).toStrictEqual([shallow, deep]);
  });

  it.each([
    [
      'a saved awaited conditional returned by a synchronous method',
      'const saved=await(flag?Promise.resolve(1).then(()=>original):{});const task=other?Promise.resolve(1):{then(){return saved}};return task.then();',
      true,
      true,
    ],
    [
      'a saved awaited conditional of new values stays new',
      'const saved=await(flag?Promise.resolve(1).then(()=>({})):{});const task=other?Promise.resolve(1):{then(){return saved}};return task.then();',
      false,
      false,
    ],
    [
      'a saved awaited Promise of a captured value',
      'const saved=await(flag?Promise.resolve(original):{});const task=other?Promise.resolve(1):{then(){return saved}};return task.then();',
      true,
      true,
    ],
    [
      'a saved conditional without an await',
      'const saved=flag?original:{};const task=other?Promise.resolve(1):{then(){return saved}};return task.then();',
      true,
      true,
    ],
    [
      'an awaited conditional written at the return of an async method',
      'const task=other?Promise.resolve(1):{async then(){return await(flag?Promise.resolve(1).then(()=>original):{})}};return await task.then();',
      true,
      true,
    ],
  ])('%s', (_name, body, shallow, deep) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, deep]);
  });
});
