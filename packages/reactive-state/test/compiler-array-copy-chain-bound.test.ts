import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A native copy (`concat`, `filter`) of an array made of earlier copies is read for the elements it
 * copies, and a layer that copies the layer before it more than once reads that layer once for each,
 * in a scene of its own, so the reads of a chain of such layers multiplied with each one: twelve
 * layers of `concat` took about ten seconds, and eight of `filter` and `concat` about four. A read
 * follows a bounded number of copies for each the code has, and past that the copy is taken to hold
 * what the code does not show, which a write through its elements is refused for, so the work stays
 * in proportion to the code. A chain of a few layers is read by every path as before.
 */

/** Milliseconds a read may take, as a guard against a hang: twelve layers of `concat` took ten seconds. */
const BUDGET = 20_000;

/** Origins a read may collect: the same twelve layers collected over seventy thousand. */
const ORIGINS = 2 ** 14;

/** A layer made of the one before, and the selector that reads the last layer, as functions of a name. */
const FORMS = {
  'concatenates the layer before to itself': {
    layer: (previous: string) => `${previous}.concat(${previous})`,
    select: (last: string) => `${last}.at(0)`,
  },
  'filters the layer before twice': {
    layer: (previous: string) => `${previous}.filter(Boolean).concat(${previous}.filter(Boolean))`,
    select: (last: string) => `${last}.at(0)`,
  },
} as const;

type Form = keyof typeof FORMS;

/** `const a0 = [original]; const a1 = a0.concat(a0);` … of `depth` layers, then the selector. */
function code(depth: number, form: Form, bottom: string): string {
  const { layer, select } = FORMS[form];
  const lines = [`const a0 = [${bottom}];`];
  for (let level = 1; level < depth; level += 1) {
    const previous = `a${String(level - 1)}`;
    lines.push(`const a${String(level)} = ${layer(previous)};`);
  }
  const last = `a${String(depth - 1)}`;
  lines.push(`${select(last)};`);
  return lines.join('\n');
}

/** What the selector answers, and how long the read took. */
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
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'chain.ts',
    `import { original } from './data'; ${code(depth, form, bottom)}`,
  );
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

describe('a chain of arrays that each copy the one before more than once', () => {
  it.each([
    ['concatenates the layer before to itself', 12],
    ['filters the layer before twice', 8],
  ] as const)(
    'reads a chain of layers that %s, %i deep, in time that grows with the chain',
    (form, depth) => {
      const { total, unresolved, ms } = read(depth, form, 'original');

      expect(ms).toBeLessThan(BUDGET);
      expect(total).toBeLessThan(ORIGINS);
      expect(unresolved).toBe(true);
    },
    120_000,
  );

  it.each([
    ['concatenates the layer before to itself', 2],
    ['concatenates the layer before to itself', 4],
    ['filters the layer before twice', 3],
  ] as const)('reads a chain of layers that %s, %i deep, by every path', (form, depth) => {
    const { imports, unresolved } = read(depth, form, 'original');

    expect(unresolved).toBe(false);
    expect(imports).toBeGreaterThan(0);
  });

  it('retains nothing of a chain made of a fresh object', () => {
    const { imports, unresolved } = read(4, 'concatenates the layer before to itself', '{}');

    expect(imports).toBe(0);
    expect(unresolved).toBe(false);
  });
});
