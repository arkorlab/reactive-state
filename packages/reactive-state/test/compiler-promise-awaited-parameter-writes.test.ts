import { describe, expect, it } from 'vitest';

import { continuationOrigins } from './support/source-origin-callees.ts';

const TASK = 'const task=flag?Promise.resolve(1):';

describe('an async source method returning an awaited formal', () => {
  it.each([
    [
      'a formal assigned a captured value is that value',
      '{async then(value){value=original;return await value}};return await task.then({});',
      true,
      true,
    ],
    [
      'a formal defaulted by nullish coalescing may be the captured value',
      '{async then(value){value=value??original;return await value}};return await task.then({});',
      true,
      true,
    ],
    [
      'a conditional assignment may replace the input',
      '{async then(value){if(flag)value=original;return await value}};return await task.then({});',
      true,
      true,
    ],
    [
      'an assignment under parentheses and a second await is read the same',
      '{async then(value){value=original;return await await (value)}};return await task.then({});',
      true,
      true,
    ],
    [
      'an assigned promise of a captured value is adopted',
      '{async then(value){value=Promise.resolve(original);return await value}};return await task.then({});',
      true,
      true,
    ],
    [
      'the catch method of the same shape is read the same',
      '{async catch(value){value=original;return await value}};return await task.catch({});',
      true,
      true,
    ],
    [
      'a formal assigned a new value drops the input behind it',
      '{async then(value){value={};return await value}};return await task.then({a:original});',
      false,
      false,
    ],
    [
      'a nullish default of a new value stays new',
      '{async then(value){value=value??{};return await value}};return await task.then({});',
      false,
      false,
    ],
    [
      'an unassigned formal keeps its input',
      '{async then(value){return await value}};return await task.then({a:original});',
      false,
      true,
    ],
    [
      'an unassigned formal handed a new value stays new',
      '{async then(value){return await value}};return await task.then({});',
      false,
      false,
    ],
    [
      'a formal assigned a member of its input reads that member',
      '{async then(value){value=value.next;return await value}};return await task.then({next:original});',
      true,
      true,
    ],
    [
      'a nullish default of a captured value keeps it without an await',
      '{async then(value){value=value??original;return value}};return await task.then({});',
      true,
      true,
    ],
    [
      'a synchronous method keeps a nullish default of a captured value',
      '{then(value){value=value??original;return value}};return await task.then({});',
      true,
      true,
    ],
    [
      'a short-circuit default of a captured value keeps it',
      '{async then(value){value=value||original;return await value}};return await task.then({});',
      true,
      true,
    ],
    [
      'an assigned conditional keeps its captured branch',
      '{async then(value){value=flag?original:value;return await value}};return await task.then({});',
      true,
      true,
    ],
    [
      'an awaited conditional of the formal and a captured value keeps both',
      '{async then(value){return await (value??original)}};return await task.then({});',
      true,
      true,
    ],
    [
      'a nullish default keeps the input behind a given argument',
      '{async then(value){value=value??{};return await value}};return await task.then({a:original});',
      false,
      true,
    ],
    [
      'an assignment after the awaited read does not apply',
      '{async then(value){const saved=await value;value=original;return saved}};return await task.then({});',
      false,
      false,
    ],
  ])('%s', (_name, source, shallow, deep) => {
    expect(continuationOrigins(`${TASK}${source}`)).toStrictEqual([shallow, deep]);
  });
});
