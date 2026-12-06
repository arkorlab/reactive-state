import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * Helpers that each return what the next one returns, from both arms of a conditional, share the
 * rest of the chain: reading each arm on its own reads the rest of the chain twice at every helper,
 * so the reads double with each helper added. A call that is followed more often than any program
 * reaches it by honest paths is taken to answer what the code does not show, which a write through
 * the result is refused for, and the origins stay as few as the helpers are.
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

/** The origins of what the last helper of a chain of `depth` answers, and how long they took. */
function read(
  depth: number,
  bottom: string,
): { readonly names: readonly string[]; readonly unresolved: boolean; readonly ms: number } {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'chain.ts',
    `import { original } from './data'; ${chain(depth, bottom)} level${String(depth)}(true);`,
  );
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

describe('a chain of helpers that share the rest of their returns', () => {
  it('reads a long chain returning an import in time that grows with the chain', () => {
    const { names, unresolved, ms } = read(DEPTH, 'original');

    expect(ms).toBeLessThan(BUDGET);
    expect(names).toContain('original');
    expect(names.length).toBeLessThan(2 ** DEPTH);
    expect(unresolved).toBe(true);
  });

  it.each([2, 4])('reads a chain of %i helpers by every path, with no origin left out', (depth) => {
    const { names, unresolved } = read(depth, 'original');

    expect(unresolved).toBe(false);
    expect(new Set(names)).toStrictEqual(new Set(['original']));
    expect(names).toHaveLength(2 ** depth);
  });

  it('retains nothing of a chain returning a fresh object', () => {
    const { names, unresolved } = read(4, '{}');

    expect(names).toStrictEqual([]);
    expect(unresolved).toBe(false);
  });
});
