import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A Set or a Map made of an earlier one is read for the elements it iterates, and a layer that
 * makes both arms of a conditional a copy of the layer before reads that layer once for each arm,
 * in a scene of its own, so the reads of a chain of such layers doubled with each one. A read
 * follows a bounded number of constructions for each the code has, and past that a collection is
 * taken to hold what the code does not show, which a write through its elements is refused for, so
 * the work stays in proportion to the code. A chain of a few layers is read by every path as before.
 */

/** Milliseconds a read may take: a chain of sixteen layers took twelve seconds. */
const BUDGET = 3000;

/** `const c0 = new Set([original]); const c1 = new Set(flag ? new Set(c0) : new Set(c0));` … of `depth` layers. */
function chain(depth: number, kind: 'Map' | 'Set', bottom: string): string {
  const lines = [
    kind === 'Set' ? `const c0 = new Set([${bottom}]);` : `const c0 = new Map([['a', ${bottom}]]);`,
  ];
  for (let level = 1; level < depth; level += 1) {
    const previous = `c${String(level - 1)}`;
    lines.push(
      `const c${String(level)} = new ${kind}(flag ? new ${kind}(${previous}) : new ${kind}(${previous}));`,
    );
  }
  return lines.join('\n');
}

/** What `[...c<depth - 1>][0]` answers, and how long the read took. */
function read(
  depth: number,
  kind: 'Map' | 'Set',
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
    `import { original } from './data'; declare const flag: boolean;\n${chain(depth, kind, bottom)}\n[...c${String(depth - 1)}][0];`,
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

describe('a chain of collections that each copy the one before in both arms of a conditional', () => {
  it.each(['Set', 'Map'] as const)(
    'reads a long chain of %ss in time that grows with the chain',
    (kind) => {
      const { imports, total, unresolved, ms } = read(16, kind, 'original');

      expect(ms).toBeLessThan(BUDGET);
      expect(total).toBeLessThan(2 ** 12);
      expect(unresolved).toBe(true);
      expect(imports).toBeGreaterThan(0);
    },
    120_000,
  );

  it.each([
    ['Set', 2],
    ['Set', 4],
    ['Map', 4],
    ['Set', 6],
  ] as const)('reads a chain of %s layers %i deep by every path', (kind, depth) => {
    const { imports, unresolved } = read(depth, kind, 'original');

    expect(unresolved).toBe(false);
    expect(imports).toBeGreaterThan(0);
  });

  it('retains nothing of a chain made of a fresh object', () => {
    const { imports, unresolved } = read(6, 'Set', '{}');

    expect(imports).toBe(0);
    expect(unresolved).toBe(false);
  });
});
