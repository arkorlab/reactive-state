import { type CallExpression, isCallExpression, type Node, type SourceFile } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { framedArgumentPrefix, framedPossibleArguments } from '../src/compiler/framed-keys.ts';
import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * The lists a `push`, `unshift`, `splice` or `fill` call spreads are expanded to tell what it stores
 * (`storedEntries`). Lists that double, each one spreading the one before it twice, hold the elements of
 * the first 2ⁿ times at run time but name them once: the work follows the lists written, and a call
 * whose first arguments' places cannot be told within a number of lists gives their places up.
 */
const BOX = 'const box: { inner?: { stack?: string } } = {};';

/** Layers `a0`, … of `layers` lists, each spreading the one before it twice, from `first`. */
const doubled = (layers: number, first: string): string => {
  const lines = [`const a0: object[] = ${first};`];
  for (let at = 1; at <= layers; at++)
    lines.push(`const a${at}: object[] = [...a${at - 1}, ...a${at - 1}];`);
  return lines.join(' ');
};

/** A function that stores the layers' last list with `call`, then copies the list. */
const program = (layers: number, first: string, call: (list: string) => string): string => {
  const stored = call(`a${layers}`);
  return `function frames(error: Error, ...unread: object[]) { ${BOX} ${doubled(layers, first)} const sources: object[] = [{ other: 1 }]; sources.${stored}; Object.assign(box, ...unread, ...sources); return box.inner?.stack; }`;
};

const CALLS: Record<string, (list: string) => string> = {
  push: (list) => `push(...${list})`,
  unshift: (list) => `unshift(...${list})`,
  splice: (list) => `splice(0, 0, ...${list})`,
  fill: (list) => `fill(...${list})`,
};

/** The first `Object.assign` call of a source. */
function assignCall(sourceFile: SourceFile): CallExpression {
  const pending: Node[] = [sourceFile];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node) && node.expression.getText(sourceFile) === 'Object.assign')
      return node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  throw new Error('no Object.assign call');
}

/** What is written past the prefix of the `Object.assign` call of `source`, as written. */
function possible(source: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'stored-argument-expansion.ts', source);
  const call = assignCall(parsed.sourceFile);
  const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
  return framedPossibleArguments(prefix).map((each) => each.getText(parsed.sourceFile));
}

/** Whether the frame reader reads anything in `source`, with the time it took in milliseconds. */
function read(source: string): { readonly found: boolean; readonly elapsed: number } {
  using api = openTypeScript();
  using parsed = parseModule(api, 'stored-argument-expansion-read.ts', source);
  const start = performance.now();
  const pending: Node[] = [parsed.sourceFile];
  let found = false;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (framedRead(node) !== undefined) found = true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return { found, elapsed: performance.now() - start };
}

/** Milliseconds a read may take: a list doubled sixteen times took half a minute on every path. */
const BUDGET = 4000;

describe('what a storing method stores, counted once for each list', () => {
  it.each(Object.entries(CALLS))(
    'names the elements of a list doubled 10 times once: %s',
    (_, call) => {
      expect(possible(program(10, '[{ inner: error }]', call))).toStrictEqual([
        '{ inner: error }',
        '{ other: 1 }',
      ]);
    },
  );

  it.each(Object.entries(CALLS))('reads the Error of a list doubled 10 times: %s', (_, call) => {
    expect(read(program(10, '[{ inner: error }]', call)).found).toBe(true);
  });

  it.each(Object.entries(CALLS))('stores nothing of lists that double empty: %s', (_, call) => {
    expect(possible(program(10, '[]', call))).toStrictEqual(['{ other: 1 }']);
  });
});

describe('what a storing method stores, within a budget of work', () => {
  it.each(Object.entries(CALLS))('reads lists doubled 40 times in time: %s', (_, call) => {
    const empty = read(program(40, '[]', call));
    const full = read(program(40, '[{ inner: error }]', call));

    expect(empty.found).toBe(false);
    expect(empty.elapsed).toBeLessThan(BUDGET);
    expect(full.found).toBe(true);
    expect(full.elapsed).toBeLessThan(BUDGET);
  });
});
