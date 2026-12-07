import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * What an awaited Promise call settles with is read for each of its callbacks in a scene of its
 * own, after the call's own answer has been read, so a chain of functions that each return both arms
 * of a conditional made of the one before doubled its reads with every layer. A read follows a
 * bounded number of calls for each the code has, and past that an awaited call is taken to settle
 * with what the code does not show, which a write through the result is refused for, so the work
 * stays in proportion to the code. A chain of a few layers is read by every path as before.
 */

/** Milliseconds a read may take: a chain of twelve layers took about five seconds. */
const BUDGET = 3000;

const FORMS = {
  'Promise.try': {
    layer: (previous: string) => `flag ? Promise.try(${previous}) : Promise.try(${previous})`,
    query: (last: string) => `await Promise.try(${last})`,
  },
  'Promise.then': {
    layer: (previous: string) =>
      `flag ? Promise.resolve(1).then(${previous}) : Promise.resolve(1).then(${previous})`,
    query: (last: string) => `await Promise.resolve(1).then(${last})`,
  },
  'Promise.catch': {
    layer: (previous: string) =>
      `flag ? Promise.reject(1).catch(${previous}) : Promise.reject(1).catch(${previous})`,
    query: (last: string) => `await Promise.reject(1).catch(${last})`,
  },
} as const;

type Form = keyof typeof FORMS;

/** `const f0 = () => original; const f1 = () => (flag ? Promise.try(f0) : Promise.try(f0));` … of `depth` layers. */
function chain(depth: number, form: Form, bottom: string): string {
  const lines = [`const f0 = () => ${bottom};`];
  for (let level = 1; level < depth; level += 1) {
    const layer = FORMS[form].layer(`f${String(level - 1)}`);
    lines.push(`const f${String(level)} = () => (${layer});`);
  }
  return lines.join('\n');
}

/** What the awaited result of the chain answers, and how long the read took. */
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
  const query = FORMS[form].query(`f${String(depth - 1)}`);
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'chain.ts',
    `import { original } from './data'; declare const flag: boolean;\n${chain(depth, form, bottom)}\n(${query});`,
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

describe('a chain of callbacks that each return both arms of a conditional of the one before', () => {
  it.each(Object.keys(FORMS) as Form[])(
    'reads a long chain of %s layers in time that grows with the chain',
    (form) => {
      const { imports, total, unresolved, ms } = read(12, form, 'original');

      expect(ms).toBeLessThan(BUDGET);
      expect(total).toBeLessThan(2 ** 10);
      expect(unresolved).toBe(true);
      expect(imports).toBeGreaterThan(0);
    },
    120_000,
  );

  it.each([
    ['Promise.try', 2],
    ['Promise.try', 4],
    ['Promise.then', 4],
    ['Promise.catch', 4],
  ] as const)('reads a chain of %s layers %i deep by every path', (form, depth) => {
    const { imports, unresolved } = read(depth, form, 'original');

    expect(unresolved).toBe(false);
    expect(imports).toBeGreaterThan(0);
  });

  it('retains nothing of a chain made of a fresh object', () => {
    const { imports, unresolved } = read(4, 'Promise.try', '({})');

    expect(imports).toBe(0);
    expect(unresolved).toBe(false);
  });
});
