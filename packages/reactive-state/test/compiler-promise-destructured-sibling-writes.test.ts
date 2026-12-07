import { describe, expect, it } from 'vitest';

import { continuationOrigins } from './support/source-origin-callees.ts';

const TASK = 'const task=flag?Promise.resolve(1):';

describe('a source method returning one binding of a destructured formal', () => {
  it.each([
    [
      'a sibling assigned a new value leaves the returned member',
      '{then({limit,items}){limit={};return items}};return await task.then({items:original,limit:{}});',
      true,
      true,
    ],
    [
      'an async method keeps the returned member past a sibling assignment',
      '{async then({limit,items}){limit={};return items}};return await task.then({items:original,limit:{}});',
      true,
      true,
    ],
    [
      'an array pattern sibling leaves the returned element',
      '{then([limit,items]){limit={};return items}};return await task.then([{},original]);',
      true,
      true,
    ],
    [
      'a nested pattern sibling leaves the returned member',
      '{then({a:{limit},items}){limit={};return items}};return await task.then({a:{limit:1},items:original});',
      true,
      true,
    ],
    [
      'a rest sibling leaves the returned member',
      '{then({items,...rest}){rest={};return items}};return await task.then({items:original,x:1});',
      true,
      true,
    ],
    [
      'a defaulted sibling leaves the returned member',
      '{then({limit=10,items}){limit={};return items}};return await task.then({items:original});',
      true,
      true,
    ],
    [
      'an alias of the returned member survives a sibling assignment',
      '{then({limit,items}){limit={};const kept=items;return kept}};return await task.then({items:original,limit:{}});',
      true,
      true,
    ],
    [
      'a sibling incremented in place keeps the returned member',
      '{then({limit,items}){limit++;return items}};return await task.then({items:original,limit:1});',
      true,
      true,
    ],
    [
      'a sibling combined in place keeps the returned member',
      '{then({limit,items}){limit+=1;return items}};return await task.then({items:original,limit:1});',
      true,
      true,
    ],
    [
      'a sibling written by a pattern keeps the returned member',
      '{then({limit,items}){[limit]=[{}];return items}};return await task.then({items:original,limit:1});',
      true,
      true,
    ],
    [
      'the returned member assigned a new value is that value',
      '{then({limit,items}){items={};return items}};return await task.then({items:original,limit:{}});',
      false,
      false,
    ],
    [
      'the returned member assigned a captured value is that value',
      '{then({limit,items}){items=original;return items}};return await task.then({items:{},limit:{}});',
      true,
      true,
    ],
    [
      'the returned member assigned beside a sibling takes its own value',
      '{then({limit,items}){limit=original;items={};return items}};return await task.then({items:original,limit:{}});',
      false,
      false,
    ],
    [
      'the returned member written in a closure may keep either value',
      '{then({limit,items}){const reset=()=>{items=original};if(flag)reset();return items}};return await task.then({items:{},limit:{}});',
      true,
      true,
    ],
    [
      'a returned sibling written in a pattern stays unknown',
      '{then({limit,items}){[items]=[original];return items}};return await task.then({items:{},limit:{}});',
      true,
      true,
    ],
    [
      'a plain formal assigned beside another keeps its own value',
      '{then(limit,items){limit={};return items}};return await task.then({},{a:original});',
      false,
      true,
    ],
  ])('%s', (_name, source, shallow, deep) => {
    expect(continuationOrigins(`${TASK}${source}`)).toStrictEqual([shallow, deep]);
  });
});
