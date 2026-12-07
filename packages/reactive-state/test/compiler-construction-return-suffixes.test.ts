import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * Classes whose constructors each answer what the next one answers, from both arms of a conditional,
 * share the rest of the chain, as helper functions do: reading each arm on its own reads the rest
 * of the chain twice at every class, so the reads double with each class added. A read follows a
 * bounded number of constructions for each construction the code has, and past that a construction
 * is taken to answer what the code does not show, which a write through the result is refused for,
 * so the work stays in proportion to the code. Honest code that builds a class from many places,
 * or through a few levels of classes, stays far below the bound.
 */

/** Milliseconds a read may take: a chain of sixteen took twenty seconds when each path was walked. */
const BUDGET = 10_000;
const DEPTH = 16;

/** How a class constructs the one below it: a `new`, or a native `Reflect.construct`. */
type Build = (next: string) => string;
const NEW: Build = (next) => `new ${next}(first)`;
const REFLECT: Build = (next) => `Reflect.construct(${next}, [first])`;

/** `class K1 { constructor(first) { return first ? new K0(first) : new K0(first); } } …` of `depth` classes. */
function chain(depth: number, bottom: string, build: Build = NEW): string {
  const lines = [`class K0 { constructor() { return ${bottom}; } }`];
  for (let level = 1; level <= depth; level += 1) {
    const next = build(`K${String(level - 1)}`);
    lines.push(
      `class K${String(level)} { constructor(first) { return first ? ${next} : ${next}; } }`,
    );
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

/** The origins of what the last class of a chain of `depth` constructs, and how long they took. */
function read(depth: number, bottom: string, build: Build = NEW): ReturnType<typeof readCode> {
  return readCode(`${chain(depth, bottom, build)} new K${String(depth)}(true);`);
}

const WRAP = 'class Wrap { constructor(x) { return x; } }';

/** `count` constructions of `Wrap`, each handing `original`, in one array a function returns. */
function manyConstructions(count: number): string {
  const built = Array.from({ length: count }, () => 'new Wrap(original)').join(', ');
  return `${WRAP} function all(){return [${built}];} all();`;
}

describe('a chain of classes that share the rest of their constructor returns', () => {
  it('reads a long chain returning an import in time that grows with the chain', () => {
    const { names, unresolved, ms } = read(DEPTH, 'original');

    expect(ms).toBeLessThan(BUDGET);
    expect(names).toContain('original');
    expect(names.length).toBeLessThan(2 ** 12);
    expect(unresolved).toBe(true);
  });

  it('reads a long chain of native constructions in time that grows with the chain', () => {
    const { names, unresolved, ms } = read(12, 'original', REFLECT);

    expect(ms).toBeLessThan(BUDGET);
    expect(names).toContain('original');
    expect(names.length).toBeLessThan(2 ** 10);
    expect(unresolved).toBe(true);
  });

  it.each([2, 4, 6, 7])(
    'reads a chain of %i classes by every path, with no origin left out',
    (depth) => {
      const { names, unresolved } = read(depth, 'original');

      expect(unresolved).toBe(false);
      expect(new Set(names)).toStrictEqual(new Set(['original']));
      expect(names).toHaveLength(2 ** depth);
    },
  );

  it('reads a short chain of native constructions by every path, with no origin left out', () => {
    const { names, unresolved } = read(4, 'original', REFLECT);

    expect(unresolved).toBe(false);
    expect(new Set(names)).toStrictEqual(new Set(['original']));
    expect(names).toHaveLength(2 ** 4);
  });

  it.each([NEW, REFLECT])('retains nothing of a chain returning a fresh object (%#)', (build) => {
    const { names, unresolved } = read(4, '{}', build);

    expect(names).toStrictEqual([]);
    expect(unresolved).toBe(false);
  });

  it.each([17, 40])(
    'reads a class built from %i places in one read, with no origin left out',
    (count) => {
      const { names, unresolved } = readCode(manyConstructions(count));

      expect(unresolved).toBe(false);
      expect(new Set(names)).toStrictEqual(new Set(['original']));
      expect(names.length).toBeGreaterThanOrEqual(count);
    },
  );
});
