import { describe, expect, it } from 'vitest';

import { continuationOrigins } from './support/source-origin-callees.ts';

describe('a destructured formal of a source method returned past its default', () => {
  it.each([
    [
      'an object pattern given no argument selects a member of its default',
      'const task=flag?Promise.resolve(1):{then({value}={value:original}){return value}};return await task.then(undefined);',
      true,
      true,
    ],
    [
      'an async method selects a member of the default of its object pattern',
      'const task=flag?Promise.resolve(1):{async then({value}={value:original}){return value}};return await task.then(undefined);',
      true,
      true,
    ],
    [
      'an array pattern given no argument selects an element of its default',
      'const task=flag?Promise.resolve(1):{then([first]=[original]){return first}};return await task.then(undefined);',
      true,
      true,
    ],
    [
      'a nested pattern selects through its default',
      'const task=flag?Promise.resolve(1):{then({a:{b}}={a:{b:original}}){return b}};return await task.then(undefined);',
      true,
      true,
    ],
    [
      'an object pattern given an object selects a member of the actual',
      'const task=flag?Promise.resolve(1):{then({value}={value:1}){return value}};return await task.then({value:original});',
      true,
      true,
    ],
    [
      'a later default reads a member of an earlier pattern',
      'const task=flag?Promise.resolve(1):{then({x},y=x){return y}};return await task.then({x:original});',
      true,
      true,
    ],
    [
      'a plain formal given no argument selects its default',
      'const task=flag?Promise.resolve(1):{then(v=original){return v}};return await task.then(undefined);',
      true,
      true,
    ],
    [
      'a plain formal given a fresh value keeps it',
      'const task=flag?Promise.resolve(1):{then(v=original){return v}};return await task.then({});',
      false,
      false,
    ],
    [
      'a defaulted pattern whose member is not returned stays fresh',
      'const task=flag?Promise.resolve(1):{then({value}={value:original}){return {}}};return await task.then(undefined);',
      false,
      false,
    ],
  ])('%s', (_name, body, shallow, deep) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, deep]);
  });
});
