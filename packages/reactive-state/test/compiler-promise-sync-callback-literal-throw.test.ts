import { describe, expect, it } from 'vitest';

import { continuationOrigins } from './support/source-origin-callees.ts';

describe('a synchronous callback that returns a literal inside an async source method', () => {
  it.each([
    [
      'a member that may throw rejects the enclosing method',
      'function fail(){throw 1}const task=flag?Promise.resolve(1):{async then(_ok,cb){return cb()}};return await task.then(()=>({}),()=>({item:fail()})).catch(()=>original);',
      true,
      true,
    ],
    [
      'an element that may throw rejects the enclosing method',
      'function fail(){throw 1}const task=flag?Promise.resolve(1):{async then(_ok,cb){return cb()}};return await task.then(()=>({}),()=>[fail()]).catch(()=>original);',
      true,
      true,
    ],
    [
      'a quiet literal settles without a rejection',
      'const task=flag?Promise.resolve(1):{async then(_ok,cb){return cb()}};return await task.then(()=>({}),()=>({item:1})).catch(()=>original);',
      false,
      false,
    ],
    [
      'a throwing member of a synchronous method throws before any catch is attached',
      'function fail(){throw 1}const task=flag?Promise.resolve(1):{then(_ok,cb){return cb()}};return await task.then(()=>({}),()=>({item:fail()})).catch(()=>original);',
      false,
      false,
    ],
  ])('%s', (_name, body, shallow, deep) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, deep]);
  });
});
