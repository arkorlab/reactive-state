import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A JSON reviver that answers what an earlier parse of the same code answered is read at every
 * depth of the keys asked, and each of those reads reads the earlier parse the same way, so the
 * reads of a chain of parses multiply with its length and with the keys read past the last one. A
 * read follows a bounded number of them for each call the code has, and past that a parse is taken
 * to answer what the code does not show, which a write through the result is refused for, so the
 * work stays in proportion to the code. A chain of a few parses is read by every path as before.
 */

/** Milliseconds a read may take: a chain of sixteen read through six keys took forty seconds. */
const BUDGET = 10_000;
const KEYS = '.x.y.z.w.v.u';

/** `const a1 = JSON.parse('{"x":0}', (key, value) => (key === "" ? a0 : value));` … of `depth` parses. */
function chain(depth: number, bottom: string, arms = 1): string {
  const lines = [
    `const a0 = JSON.parse('{"x":0}', (key, value) => (key === "" ? ${bottom} : value));`,
  ];
  for (let level = 1; level < depth; level += 1) {
    const previous = `a${String(level - 1)}`;
    const answer = Array.from({ length: arms }, (_, arm) =>
      arm === 0 ? `key === "" ? ${previous}` : `key === "x${String(arm)}" ? ${previous}`,
    ).join(' : ');
    lines.push(
      `const a${String(level)} = JSON.parse('{"x":0}', (key, value) => (${answer} : value));`,
    );
  }
  return lines.join('\n');
}

/** The origins of what `a<depth - 1>` read through `keys` answers, and how long they took. */
function read(
  depth: number,
  bottom: string,
  keys: string,
  arms = 1,
): {
  readonly names: readonly string[];
  readonly total: number;
  readonly unresolved: boolean;
  readonly ms: number;
} {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'chain.ts',
    `import { original } from './data'; ${chain(depth, bottom, arms)}\na${String(depth - 1)}${keys};`,
  );
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  const start = performance.now();
  const held = heldByValue(result.expression, []);
  const ms = performance.now() - start;
  return {
    names: held.filter(({ imported }) => imported.name === 'original').map(() => 'original'),
    total: held.length,
    unresolved: held.some((each) => each.unresolved === true),
    ms,
  };
}

describe('a chain of JSON parses whose revivers answer the parse before', () => {
  it('reads a long chain read through many keys in time that grows with the chain', () => {
    const { names, total, unresolved, ms } = read(12, 'original', KEYS);

    expect(ms).toBeLessThan(BUDGET);
    expect(names).toContain('original');
    expect(total).toBeLessThan(2 ** 12);
    expect(unresolved).toBe(true);
  }, 120_000);

  it('reads a long chain whose revivers answer in two arms in time that grows with the chain', () => {
    const { names, total, unresolved, ms } = read(16, 'original', '.x.y.z', 2);

    expect(ms).toBeLessThan(BUDGET);
    expect(names).toContain('original');
    expect(total).toBeLessThan(2 ** 12);
    expect(unresolved).toBe(true);
  }, 120_000);

  it.each([
    [2, '.x'],
    [4, '.x'],
    [4, '.x.y.z'],
    [8, '.x'],
  ] as const)('reads a chain of %i parses through %s by every path', (depth, keys) => {
    const { names, unresolved } = read(depth, 'original', keys);

    expect(unresolved).toBe(false);
    expect(new Set(names)).toStrictEqual(new Set(['original']));
  });

  it('retains nothing of a chain whose first reviver answers a fresh object', () => {
    const { names, unresolved } = read(6, '{}', '.x.y');

    expect(names).toStrictEqual([]);
    expect(unresolved).toBe(false);
  });
});
