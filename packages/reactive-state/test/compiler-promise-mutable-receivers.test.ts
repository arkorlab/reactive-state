import { describe, expect, it } from 'vitest';

import { continuationOrigins } from './support/source-origin-callees.ts';

/** A `let` or `var` receiver may hold a Promise as a `const` alias does, so its handlers still run. */
describe('continuations on a mutable receiver inside an async source method', () => {
  it.each([
    [
      'const bound to Promise.resolve',
      'const task = Promise.resolve(0); return await task.then(() => original);',
    ],
    [
      'let bound to Promise.resolve',
      'let task = Promise.resolve(0); return await task.then(() => original);',
    ],
    [
      'var bound to Promise.resolve',
      'var task = Promise.resolve(0); return await task.then(() => original);',
    ],
    [
      'const bound to an unknown call',
      'const task = load(1); return await task.then(() => original);',
    ],
    ['let bound to an unknown call', 'let task = load(1); return await task.then(() => original);'],
    ['let bound to fetch', "let task = fetch('/x'); return await task.then(() => original);"],
    [
      'let bound to a member call',
      'let task = client.load(1); return await task.then(() => original);',
    ],
    ['let with catch', 'let task = load(1); return await task.catch(() => original);'],
    [
      'let with a rejection handler',
      'let task = load(1); return await task.then(() => 1, () => original);',
    ],
    [
      'let before a second handler',
      'let task = load(1); return await task.then(() => 1).then(() => original);',
    ],
    [
      'let declared first and assigned once',
      'let task; task = Promise.resolve(0); return await task.then(() => original);',
    ],
    [
      'let declared with a Promise type',
      'let task: Promise<number> = load(1); return await task.then(() => original);',
    ],
  ])('answers the formal a handler returns: %s', (_name, body) => {
    expect(continuationOrigins(body)).toStrictEqual([true, true]);
  });

  it.each([
    [
      'reassigned on a branch',
      'let task = Promise.resolve(0); if (flag) task = load(1); return await task.then(() => original);',
    ],
    [
      'an unknown call reassigned on a branch',
      'let task = load(1); if (flag) task = other(2); return await task.then(() => original);',
    ],
    [
      'a plain value reassigned to a promise on a branch',
      'let task = 0; if (flag) task = Promise.resolve(0); return await task.then(() => original);',
    ],
    [
      'reassigned in a loop',
      'let task = load(1); for (const x of xs) task = load(x); return await task.then(() => original);',
    ],
    [
      'a chain that continues itself',
      'let task = load(1); task = task.then(() => 1); return await task.then(() => original);',
    ],
    [
      'a chain that continues itself on a branch',
      'let task = load(1); if (flag) task = task.then(() => 1); return await task.catch(() => original);',
    ],
    [
      'an alias of another variable that is reassigned',
      'let first = load(1); if (flag) first = load(2); let task = first; return await task.then(() => original);',
    ],
    [
      'replaced before the call by another promise',
      'let task = load(1); task = Promise.resolve(2); return await task.then(() => original);',
    ],
  ])('follows what the variable may hold: %s', (_name, body) => {
    expect(continuationOrigins(body)).toStrictEqual([true, true]);
  });

  it.each([
    [
      'unawaited, the new promise is not the formal',
      'let task = load(1); return task.then(() => original);',
      false,
    ],
    [
      'a handler that wraps the formal',
      'let task = load(1); return await task.then(() => ({ original }));',
      false,
    ],
    [
      'unawaited after a reassignment',
      'let task = load(1); if (flag) task = load(2); return task.then(() => original);',
      false,
    ],
  ])('keeps the shallow and deep reads apart: %s', (_name, body, shallow) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, true]);
  });

  it.each([
    ['a quiet handler', 'let task = load(1); return await task.then(() => 1);'],
    [
      'a quiet handler after a reassignment',
      'let task = load(1); if (flag) task = other(2); return await task.then(() => 1);',
    ],
    [
      'a handler that reads the result',
      "let task = fetch('/x'); return await task.then((r) => r.json());",
    ],
    [
      'a handler that reads the result after a reassignment',
      "let task = fetch('/x'); if (flag) task = fetch('/y'); return await task.then((r) => r.json());",
    ],
    [
      'a recovery after a handler that reads',
      "let task = fetch('/x'); return await task.then((r) => r.json()).catch(() => null);",
    ],
    [
      'a finalizer, whose value is dropped',
      'let task = load(1); return await task.finally(() => original);',
    ],
    [
      'a receiver declared as no Promise',
      'type Cached = { then(cb: () => object): object }; let task: Cached = load(1); return await task.then(() => original);',
    ],
    [
      'a receiver that only holds objects',
      'let task = { then: () => 1 }; if (flag) task = { then: () => 2 }; return await task.then(() => original);',
    ],
  ])('answers no formal origin: %s', (_name, body) => {
    expect(continuationOrigins(body)).toStrictEqual([false, false]);
  });

  it.each([
    [
      'a handler that drops the formal the promise held',
      'let task = Promise.resolve(original); return await task.then(() => 1);',
    ],
    [
      'the same after a reassignment',
      'let task = Promise.resolve(original); if (flag) task = Promise.resolve(2); return await task.then(() => 1);',
    ],
    [
      'a call handed the formal',
      'let task = load(original); if (flag) task = load(2); return await task.then(() => 1);',
    ],
  ])('keeps the answer of a read that handed the formal on: %s', (_name, body) => {
    expect(continuationOrigins(body)).toStrictEqual([true, true]);
  });

  it('leaves a const alias as precise as before', () => {
    const body = 'const task = Promise.resolve(original); return await task.then(() => 1);';

    expect(continuationOrigins(body)).toStrictEqual([false, false]);
  });

  it.each([
    ['a method written onto the variable', 'task.then = () => 1;'],
    ['a method assigned onto the variable', 'Object.assign(task, { then: () => 1 });'],
    ['a method defined on the variable', "Object.defineProperty(task, 'then', { value: f });"],
  ])('reads a variable like the const alias when it has its own method: %s', (_name, write) => {
    const call = 'return await task.then(() => original);';
    const mutable = continuationOrigins(`let task = Promise.resolve(0); ${write} ${call}`);

    expect(mutable).toStrictEqual(
      continuationOrigins(`const task = Promise.resolve(0); ${write} ${call}`),
    );
  });
});
