import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A native selector (`at`, `find`, `slice`) of an array made of earlier arrays is read through every
 * spread the array holds, and a layer that spreads the layer before twice reaches that layer by two
 * routes, so the routes of a chain of such layers doubled with each one and the leaf was read once
 * for each. A reading of an array that has been read already, at the same place, is not read again:
 * the leaf is reached once, and the work stays in proportion to the code however its spreads reach
 * each other. A chain of a few layers is read as before.
 */

/** Milliseconds a read may take: a chain of twenty layers took about fifteen seconds. */
const BUDGET = 3000;

/** A layer made of the one before, and the selector that reads the last layer, as functions of a name. */
const FORMS = {
  'spreads the layer before twice': {
    layer: (previous: string) => `[...${previous}, ...${previous}]`,
    select: (last: string) => `${last}.at(0)`,
  },
  'spreads the layer before twice and is searched': {
    layer: (previous: string) => `[...${previous}, ...${previous}]`,
    select: (last: string) => `${last}.find((each) => each)`,
  },
  'spreads the layer before twice and is copied': {
    layer: (previous: string) => `[...${previous}, ...${previous}]`,
    select: (last: string) => `${last}.slice()[0]`,
  },
} as const;

type Form = keyof typeof FORMS;

/** `const a0 = [original]; const a1 = [...a0, ...a0];` … of `depth` layers, then the selector. */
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

describe('a chain of arrays that each spread the one before more than once', () => {
  it.each(Object.keys(FORMS) as Form[])(
    'reads a long chain of layers that %s in time that grows with the chain',
    (form) => {
      const { imports, total, ms } = read(20, form, 'original');

      expect(ms).toBeLessThan(BUDGET);
      expect(total).toBeLessThan(2 ** 8);
      expect(imports).toBeGreaterThan(0);
    },
    120_000,
  );

  it.each([
    ['spreads the layer before twice', 2],
    ['spreads the layer before twice', 6],
    ['spreads the layer before twice and is searched', 4],
    ['spreads the layer before twice and is copied', 5],
  ] as const)('reads a chain of layers that %s, %i deep, by every path', (form, depth) => {
    const { imports, unresolved } = read(depth, form, 'original');

    expect(unresolved).toBe(false);
    expect(imports).toBeGreaterThan(0);
  });

  it('retains nothing of a chain made of a fresh object', () => {
    const { imports, unresolved } = read(8, 'spreads the layer before twice', '{}');

    expect(imports).toBe(0);
    expect(unresolved).toBe(false);
  });
});
