import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A native `Array(...)` or `new Array(...)` keeps its original arguments, and a layer that wraps
 * the one before in both arms of a conditional reads that layer once for each arm, in a scene of
 * its own, so the reads of a chain of such layers, and the origins they answered, doubled with each
 * one. A read follows a bounded number of constructions for each the code has, and past that an
 * array is taken to hold what the code does not show, which a write through its elements is
 * refused for, so the work stays in proportion to the code. A chain of a few layers is read by
 * every path as before.
 */

/** Milliseconds a read may take: a chain of eighteen layers took about twelve seconds. */
const BUDGET = 3000;

type Form = 'call' | 'mixed' | 'new' | 'pair';

/** One layer: both arms of a conditional wrap the name `previous` stands for, in each constructor form. */
const LAYERS: Readonly<Record<Form, (previous: string) => string>> = {
  new: (previous) => `flag ? new Array(${previous}) : new Array(${previous})`,
  call: (previous) => `flag ? Array(${previous}) : Array(${previous})`,
  mixed: (previous) => `flag ? new Array(${previous}) : Array(${previous})`,
  pair: (previous) => `flag ? new Array(${previous}, 'left') : Array(${previous}, 'right')`,
};

/** `const a0 = [original]; const a1 = flag ? new Array(a0) : new Array(a0);` … of `depth` layers. */
function chain(depth: number, form: Form, bottom: string): string {
  const lines = [`const a0 = [${bottom}];`];
  for (let level = 1; level < depth; level += 1) {
    const previous = `a${String(level - 1)}`;
    lines.push(`const a${String(level)} = ${LAYERS[form](previous)};`);
  }
  return lines.join('\n');
}

/** What `a<depth - 1>[0]` answers, and how long the read took. */
function read(
  depth: number,
  form: Form,
  bottom: string,
): {
  readonly imports: number;
  readonly total: number;
  readonly unresolved: boolean;
  readonly ms: number;
} {
  const top = `a${String(depth - 1)}`;
  const code = `import { original } from './data'; declare const flag: boolean;\n${chain(depth, form, bottom)}\n${top}[0];`;
  using api = openTypeScript();
  using parsed = parseModule(api, 'chain.ts', code);
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  const start = performance.now();
  const held = heldByValue(result.expression, []);
  const ms = performance.now() - start;
  return {
    imports: held.filter(({ imported }) => imported.name === 'original').length,
    total: held.length,
    unresolved: held.some((each) => each.unresolved === true),
    ms,
  };
}

describe('a chain of arrays that each wrap the one before in both arms of a conditional', () => {
  it.each(['new', 'call', 'mixed', 'pair'] as const)(
    'reads a long chain of %s constructions in time that grows with the chain',
    (form) => {
      const { imports, total, unresolved, ms } = read(18, form, 'original');

      expect(ms).toBeLessThan(BUDGET);
      expect(total).toBeLessThan(2 ** 12);
      expect(unresolved).toBe(true);
      expect(imports).toBeGreaterThan(0);
    },
    120_000,
  );

  it.each([
    ['new', 2],
    ['new', 4],
    ['call', 4],
    ['mixed', 4],
    ['pair', 4],
    ['new', 6],
  ] as const)('reads a chain of %s constructions %i deep by every path', (form, depth) => {
    const { imports, total, unresolved } = read(depth, form, 'original');

    expect(unresolved).toBe(false);
    expect(imports).toBe(2 ** (depth - 1));
    expect(total).toBeLessThan(2 ** (depth + 2));
  });

  it('retains nothing of a chain made of a fresh object', () => {
    const { imports, unresolved } = read(6, 'new', '{}');

    expect(imports).toBe(0);
    expect(unresolved).toBe(false);
  });
});
