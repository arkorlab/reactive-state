import { describe, expect, it } from 'vitest';

import { continuationOrigins } from './support/source-origin-callees.ts';

/** A call no source can be found for may return a native Promise, so its continuations still run. */
describe('continuations on the result of an unread call inside an async source method', () => {
  it.each([
    ['then on an unresolved call', 'return await load(1).then(() => original);'],
    ['then on fetch', "return await fetch('/x').then(() => original);"],
    ['then on a member call', 'return await client.load(1).then(() => original);'],
    ['a block body', 'return await load(1).then((r) => { return original; });'],
    ['catch', 'return await load(1).catch(() => original);'],
    ['the rejection handler of then', 'return await load(1).then(() => 1, () => original);'],
    ['a handler before a catch', 'return await load(1).then(() => original).catch(() => 2);'],
    ['a handler after a handler', 'return await load(1).then(() => 1).then(() => original);'],
    ['a catch after a handler', 'return await load(1).then(() => 1).catch(() => original);'],
    ['a saved receiver', 'const p = load(1); return await p.then(() => original);'],
    ['a saved receiver with catch', 'const p = load(1); return await p.catch(() => original);'],
    [
      'unread calls on either branch',
      'return await (flag ? load(1) : load(2)).then(() => original);',
    ],
  ])('answers the formal a handler returns: %s', (_name, body) => {
    expect(continuationOrigins(body)).toStrictEqual([true, true]);
  });

  it.each([
    ['unawaited, the new promise is not the formal', 'return load(1).then(() => original);', false],
    ['a handler that wraps the formal', 'return await load(1).then(() => ({ original }));', false],
  ])('keeps the shallow and deep reads apart: %s', (_name, body, shallow) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, true]);
  });

  it.each([
    ['a handler that reads the result', "return await fetch('/x').then((r) => r.json());"],
    [
      'a handler that destructures the result',
      "return await fetch('/x').then(({ data }) => data);",
    ],
    ['a handler that returns the result', "return await fetch('/x').then((r) => r);"],
    ['an unawaited handler that reads the result', "return fetch('/x').then((r) => r.json());"],
    [
      'a recovery after a handler that reads',
      "return await fetch('/x').then((r) => r.json()).catch(() => null);",
    ],
    [
      'a recovery that returns the reason after a quiet handler',
      "return await fetch('/x').then(() => 1).catch((e) => e);",
    ],
    [
      'a handler after a handler that reads',
      "return await fetch('/x').then((r) => r.json()).then((r) => 2);",
    ],
    ['a recovery that returns the reason of the call', "return await fetch('/x').catch((e) => e);"],
    ['a handler that wraps the result', "return await fetch('/x').then((r) => ({ r }));"],
    ['a quiet handler', 'return await load(1).then(() => 1);'],
    [
      'a receiver declared as no Promise',
      'type Cached = { then(cb: () => object): object }; const task: Cached = load(1); return await task.then(() => original);',
    ],
    [
      'a receiver declared as nullish',
      'const task: undefined | null = load(1); return await task?.then(() => original);',
    ],
    ['a finalizer, whose value is dropped', 'return await load(1).finally(() => original);'],
    [
      'a finalizer after a quiet handler',
      'return await load(1).then(() => 1).finally(() => original);',
    ],
  ])('answers no formal origin: %s', (_name, body) => {
    expect(continuationOrigins(body)).toStrictEqual([false, false]);
  });

  it.each([
    ['a native resolve', 'return await Promise.resolve(1).then(() => original);', true, true],
    ['an unawaited native resolve', 'return Promise.resolve(1).then(() => original);', false, true],
    ['a call handed the formal', 'return await load(original).then(() => original);', true, true],
    [
      'a call handed the formal and a quiet handler',
      'return load(original).then(() => 1);',
      true,
      true,
    ],
    ['fetch handed the formal', 'return await fetch(original).then((r) => r.json());', true, true],
  ])('keeps the answer of a receiver it already read: %s', (_name, body, shallow, deep) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, deep]);
  });
});
