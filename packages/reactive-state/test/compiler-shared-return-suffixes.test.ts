import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * Helpers that each return what the next one returns, from both arms of a conditional, share the
 * rest of the chain: reading each arm on its own reads the rest of the chain twice at every helper,
 * so the reads double with each helper added. A read follows a bounded number of calls for each call
 * the code has, and past that a call is taken to answer what the code does not show, which a write
 * through the result is refused for, so the work stays in proportion to the code. Honest code that
 * calls a helper from many places, or through a few levels of helpers, stays far below the bound.
 */

/** Milliseconds a read may take: a chain of fourteen took a minute when each path was walked. */
const BUDGET = 10_000;
const DEPTH = 14;

/** `function level1(first) { return first ? level0() : level0(); } …` of `depth` helpers. */
function chain(depth: number, bottom: string): string {
  const lines = [`function level0() { return ${bottom}; }`];
  for (let level = 1; level <= depth; level += 1) {
    const next = `level${String(level - 1)}(first)`;
    lines.push(`function level${String(level)}(first) { return first ? ${next} : ${next}; }`);
  }
  return lines.join('\n');
}

/** The origins of what the last statement of `code`, after an import of `original`, answers, and how long they took. */
function readCode(code: string): {
  readonly names: readonly string[];
  readonly unresolved: boolean;
  readonly ms: number;
} {
  using api = openTypeScript();
  using parsed = parseModule(api, 'chain.ts', `import { original } from './data'; ${code}`);
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  const start = performance.now();
  const held = heldByValue(result.expression, []);
  const ms = performance.now() - start;
  return {
    names: held.filter((each) => each.unresolved !== true).map(({ imported }) => imported.name),
    unresolved: held.some((each) => each.unresolved === true),
    ms,
  };
}

/** The origins of what the last helper of a chain of `depth` answers, and how long they took. */
function read(depth: number, bottom: string): ReturnType<typeof readCode> {
  return readCode(`${chain(depth, bottom)} level${String(depth)}(true);`);
}

const HELPERS = 'function inner(x){return x;} function wrap(x){return inner(x);}';
const DEEP = [
  'function d3(x){return x;}',
  'function d2(x){return d3(x);}',
  'function d1(x){return d2(x);}',
  'function d0(x){return d1(x);}',
].join(' ');

/** `count` calls of `callee`, each handing `original`, in one array a function returns. */
function manyCalls(prelude: string, callee: string, count: number): string {
  const calls = Array.from({ length: count }, () => `${callee}(original)`).join(', ');
  return `${prelude} function all(){return [${calls}];} all();`;
}

/** `count` functions that each call `wrap` once, and one function answering whichever of them runs. */
function manyCallers(count: number): string {
  const indexes = Array.from({ length: count }, (_, index) => String(index));
  const callers = indexes.map((index) => `function c${index}(){return wrap(original);}`);
  const alternatives = indexes.map((index) => `c${index}()`).join(' ?? ');
  return `${HELPERS} ${callers.join(' ')} function pick(){return ${alternatives};} pick();`;
}

describe('a chain of helpers that share the rest of their returns', () => {
  it('reads a long chain returning an import in time that grows with the chain', () => {
    const { names, unresolved, ms } = read(DEPTH, 'original');

    expect(ms).toBeLessThan(BUDGET);
    expect(names).toContain('original');
    expect(names.length).toBeLessThan(2 ** DEPTH);
    expect(unresolved).toBe(true);
  });

  it.each([2, 4, 6, 7])(
    'reads a chain of %i helpers by every path, with no origin left out',
    (depth) => {
      const { names, unresolved } = read(depth, 'original');

      expect(unresolved).toBe(false);
      expect(new Set(names)).toStrictEqual(new Set(['original']));
      expect(names).toHaveLength(2 ** depth);
    },
  );

  it('reads a longer chain in time that grows with the chain, not with the paths through it', () => {
    const { names, unresolved, ms } = read(24, 'original');

    expect(ms).toBeLessThan(BUDGET);
    expect(names).toContain('original');
    expect(names.length).toBeLessThan(2 ** 12);
    expect(unresolved).toBe(true);
  });

  it('retains nothing of a chain returning a fresh object', () => {
    const { names, unresolved } = read(4, '{}');

    expect(names).toStrictEqual([]);
    expect(unresolved).toBe(false);
  });

  // Calls the code has in many places are reads of their own: a helper many calls share is read
  // for each of them, and none of them is refused.
  it.each([17, 40])(
    'reads a helper called from %i places in one read, with no origin left out',
    (count) => {
      const { names, unresolved } = readCode(manyCalls(HELPERS, 'wrap', count));

      expect(unresolved).toBe(false);
      expect(new Set(names)).toStrictEqual(new Set(['original']));
      expect(names.length).toBeGreaterThanOrEqual(count);
    },
  );

  it.each([17, 40])('reads a helper %i functions call, with no origin left out', (count) => {
    const { names, unresolved } = readCode(manyCallers(count));

    expect(unresolved).toBe(false);
    expect(new Set(names)).toStrictEqual(new Set(['original']));
    expect(names.length).toBeGreaterThanOrEqual(count);
  });

  it.each([17, 40])(
    'reads %i calls of a helper that calls helpers through four levels',
    (count) => {
      const { names, unresolved } = readCode(manyCalls(DEEP, 'd0', count));

      expect(unresolved).toBe(false);
      expect(new Set(names)).toStrictEqual(new Set(['original']));
      expect(names.length).toBeGreaterThanOrEqual(count);
    },
  );
});
