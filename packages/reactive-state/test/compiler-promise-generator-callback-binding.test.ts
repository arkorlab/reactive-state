import { describe, expect, it } from 'vitest';

import { continuationOrigins } from './support/source-origin-callees.ts';

describe('generator callbacks invoked by an async source method', () => {
  it.each([
    [
      'a destructured generator formal given no argument rejects',
      'const task=flag?Promise.resolve({}):{async then(cb){return cb()}};return await task.then(function*({x}){yield 1}).catch(()=>original);',
      true,
      true,
    ],
    [
      'a destructured async generator formal given no argument rejects',
      'const task=flag?Promise.resolve({}):{async then(cb){return cb()}};return await task.then(async function*({x}){yield 1}).catch(()=>original);',
      true,
      true,
    ],
    [
      'a destructured generator formal given an object binds',
      'const task=flag?Promise.resolve({}):{async then(cb){return cb({})}};return await task.then(function*({x}){yield 1}).catch(()=>original);',
      false,
      false,
    ],
    [
      'a plain generator formal given no argument binds',
      'const task=flag?Promise.resolve({}):{async then(cb){return cb()}};return await task.then(function*(v){yield 1}).catch(()=>original);',
      false,
      false,
    ],
    [
      'a defaulted destructured generator formal binds',
      'const task=flag?Promise.resolve({}):{async then(cb){return cb()}};return await task.then(function*({x}={}){yield 1}).catch(()=>original);',
      false,
      false,
    ],
  ])('%s', (_name, body, shallow, deep) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, deep]);
  });
});
