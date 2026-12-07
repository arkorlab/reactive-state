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
 * stays in proportion to the code. A chain of promises made of one another through variables is
 * read for what each awaited one is made of the same way. A chain of a few layers is read by every
 * path as before.
 */

/** Milliseconds a read may take: a chain of twelve layers took about five seconds. */
const BUDGET = 3000;

const FORMS = {
  'Promise.try': {
    layer: (previous: string) => `flag ? Promise.try(${previous}) : Promise.try(${previous})`,
    query: (last: string) => `await Promise.try(${last})`,
    long: 12,
  },
  'Promise.then': {
    layer: (previous: string) =>
      `flag ? Promise.resolve(1).then(${previous}) : Promise.resolve(1).then(${previous})`,
    query: (last: string) => `await Promise.resolve(1).then(${last})`,
    long: 12,
  },
  'Promise.catch': {
    layer: (previous: string) =>
      `flag ? Promise.reject(1).catch(${previous}) : Promise.reject(1).catch(${previous})`,
    query: (last: string) => `await Promise.reject(1).catch(${last})`,
    long: 12,
  },
  'Promise.resolve': {
    layer: (previous: string) =>
      `flag ? Promise.resolve(${previous}) : Promise.resolve(${previous})`,
    query: (last: string) => `await ${last}`,
    long: 9,
    variables: true,
  },
  'new Promise': {
    layer: (previous: string) =>
      `flag ? new Promise((resolve) => resolve(${previous})) : new Promise((resolve) => resolve(${previous}))`,
    query: (last: string) => `await ${last}`,
    long: 14,
    variables: true,
  },
} as const;

type Form = keyof typeof FORMS;

/** Whether `form` makes each layer a promise held by a variable, not a function that returns one. */
function byVariables(form: Form): boolean {
  return 'variables' in FORMS[form];
}

/**
 * `const f0 = () => original; const f1 = () => (flag ? Promise.try(f0) : Promise.try(f0));` … of
 * `depth` layers, or `const f0 = Promise.resolve(original); const f1 = flag ? Promise.resolve(f0) :
 * Promise.resolve(f0);` … where the layers are held by variables.
 */
function chain(depth: number, form: Form, bottom: string): string {
  const variables = byVariables(form);
  const lines = [
    variables ? `const f0 = Promise.resolve(${bottom});` : `const f0 = () => ${bottom};`,
  ];
  for (let level = 1; level < depth; level += 1) {
    const layer = FORMS[form].layer(`f${String(level - 1)}`);
    const made = variables ? layer : `() => (${layer})`;
    lines.push(`const f${String(level)} = ${made};`);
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

const CALLBACKS = (Object.keys(FORMS) as Form[]).filter((form) => !byVariables(form));
const VARIABLES = (Object.keys(FORMS) as Form[]).filter((form) => byVariables(form));

describe('a chain of callbacks that each return both arms of a conditional of the one before', () => {
  it.each(CALLBACKS)(
    'reads a long chain of %s layers in time that grows with the chain',
    (form) => {
      const { imports, total, unresolved, ms } = read(FORMS[form].long, form, 'original');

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

describe('a chain of promises that each wrap the one before in both arms of a conditional', () => {
  it.each(VARIABLES)(
    'reads a long chain of %s layers in time that grows with the chain',
    (form) => {
      const { imports, total, unresolved, ms } = read(FORMS[form].long, form, 'original');

      expect(ms).toBeLessThan(BUDGET);
      expect(total).toBeLessThan(2 ** 12);
      expect(unresolved).toBe(true);
      expect(imports).toBeGreaterThan(0);
    },
    120_000,
  );

  it.each(VARIABLES.flatMap((form) => [2, 4].map((depth) => [form, depth] as const)))(
    'reads a chain of %s layers %i deep by every path',
    (form, depth) => {
      const { imports, unresolved } = read(depth, form, 'original');

      expect(unresolved).toBe(false);
      expect(imports).toBeGreaterThan(0);
    },
  );

  it.each(VARIABLES)('retains nothing of a chain of %s layers made of a fresh object', (form) => {
    const { imports, unresolved } = read(4, form, '({})');

    expect(imports).toBe(0);
    expect(unresolved).toBe(false);
  });
});
