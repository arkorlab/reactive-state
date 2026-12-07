import type { Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * A reduction of an array held by a name (`const values = [...]; values.reduce(...)`) is read from
 * the endpoint of its direction: without an initial value the accumulator starts at the first
 * element (the last, for `reduceRight`), and a reducer that returns its current element returns the
 * last one (the first, for `reduceRight`). The positions of a name's array are not read, so the
 * endpoint stands as an index from the start or the end; an array written in the call keeps its
 * exact positions. A name's reduction was read over every element, and a reducer that only
 * returns fixed data was refused for an Error that sits in the middle. Native reduction skips a
 * hole, so an endpoint index is taken only where the written array shows its element present: at a
 * hole at the end (`[, error]`, `[error, ,]`) the first or last present element is another one, and
 * the reduction is read over every element. The written ends are not the array's where a native
 * call that moves or removes elements (`reverse`, `shift`, `pop`, `splice`, `copyWithin`) can run
 * first, and a reducer that is not read (passed by name, where the caller reads none) may return
 * any element: both stay read over every element, as before the endpoints were read.
 */
const DATA = '{ stack: "fixed" }';

interface Case {
  readonly id: string;
  readonly body: string;
  readonly refused: boolean;
}

const CASES: readonly Case[] = [
  {
    id: 'reduce-named-data-first',
    body: `const values = [${DATA}, error]; return values.reduce(() => (${DATA})).stack;`,
    refused: false,
  },
  {
    id: 'reduce-right-named-data-last',
    body: `const values = [error, ${DATA}]; return values.reduceRight(() => (${DATA})).stack;`,
    refused: false,
  },
  {
    id: 'reduce-named-returned-item-is-last-data',
    body: `const values = [error, ${DATA}]; return values.reduce((_total: any, item) => item, ${DATA}).stack;`,
    refused: false,
  },
  {
    id: 'reduce-right-named-returned-item-is-first-data',
    body: `const values = [${DATA}, error]; return values.reduceRight((_total: any, item) => item, ${DATA}).stack;`,
    refused: false,
  },
  {
    id: 'reduce-named-error-first-is-refused (pin)',
    body: `const values = [error, ${DATA}]; return values.reduce(() => (${DATA})).stack;`,
    refused: true,
  },
  {
    id: 'reduce-right-named-error-last-is-refused (pin)',
    body: `const values = [${DATA}, error]; return values.reduceRight(() => (${DATA})).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-returned-item-is-last-error (pin)',
    body: `const values = [${DATA}, error]; return values.reduce((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-right-named-returned-item-is-first-error (pin)',
    body: `const values = [error, ${DATA}]; return values.reduceRight((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-leading-hole-error-second',
    body: 'const values = [, error]; return values.reduce((total) => total).stack;',
    refused: true,
  },
  {
    id: 'reduce-right-named-trailing-hole-error-first',
    body: 'const values = [error, ,]; return values.reduceRight((total) => total).stack;',
    refused: true,
  },
  {
    id: 'reduce-named-returned-item-before-trailing-holes',
    body: `const values = [${DATA}, error, ,]; return values.reduce((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-right-named-returned-item-after-leading-hole',
    body: `const values = [, error, ${DATA}]; return values.reduceRight((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-hole-in-the-middle (pin)',
    body: `const values = [${DATA}, , error]; return values.reduce(() => (${DATA})).stack;`,
    refused: false,
  },
  {
    id: 'reduce-named-length-read-elsewhere (pin)',
    body: `const values = [${DATA}, error]; const count = values.length; return values.reduce(() => (${DATA})).stack + count;`,
    refused: false,
  },
  {
    id: 'reduce-named-mapped-elsewhere (pin)',
    body: `const values = [error, ${DATA}]; const copy = values.map((value) => value); return values.reduceRight(() => (${DATA})).stack + copy.length;`,
    refused: false,
  },
  {
    id: 'reduce-named-reducer-returns-later-error',
    body: `const pick = (_total: any, item: any) => item; const values = [${DATA}, error]; return values.reduce(pick).stack;`,
    refused: true,
  },
  {
    id: 'reduce-right-named-declaration-returns-earlier-error',
    body: `function pick(_total: any, item: any) { return item; } const values = [error, ${DATA}]; return values.reduceRight(pick).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-reducer-data-only (pin)',
    body: `const pick = (_total: any, item: any) => item; const values = [${DATA}, ${DATA}]; return values.reduce(pick).stack;`,
    refused: false,
  },
  {
    id: 'reduce-named-reversed-first-is-error',
    body: `const values = [${DATA}, error]; values.reverse(); return values.reduce((total: any) => total).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-reversed-returned-item-is-error',
    body: `const values = [error, ${DATA}]; values.reverse(); return values.reduce((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-right-named-reversed-first-is-error',
    body: `const values = [${DATA}, error]; values.reverse(); return values.reduceRight((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-shifted-first-is-error',
    body: `const values = [${DATA}, error, ${DATA}]; values.shift(); return values.reduce((total: any) => total).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-popped-last-is-error',
    body: `const values = [${DATA}, error, ${DATA}]; values.pop(); return values.reduce((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-spliced-last-is-error',
    body: `const values = [${DATA}, error, ${DATA}]; values.splice(2, 1); return values.reduce((_total: any, item) => item, ${DATA}).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-copied-within-first-is-error',
    body: `const values = [${DATA}, error]; values.copyWithin(0, 1); return values.reduce((total: any) => total).stack;`,
    refused: true,
  },
  {
    id: 'reduce-named-other-array-reversed (pin)',
    body: `const other = [${DATA}, ${DATA}]; other.reverse(); const values = [${DATA}, error]; return values.reduce(() => (${DATA})).stack + other.length;`,
    refused: false,
  },
  {
    id: 'reduce-named-reversed-after-the-reduction (pin)',
    body: `const values = [${DATA}, error]; const found = values.reduce(() => (${DATA})).stack; values.reverse(); return found;`,
    refused: false,
  },
  {
    id: 'reduce-written-data-first (pin)',
    body: `return [${DATA}, error].reduce(() => (${DATA})).stack;`,
    refused: false,
  },
];

describe('reductions of an array held by a name', () => {
  it.each(CASES)('$id', ({ body, refused }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'reduce-endpoints.ts',
      `function frames(error: Error) { ${body} }`,
    );
    const pending: Node[] = [parsed.sourceFile];
    let found = false;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (framedRead(node) !== undefined) found = true;
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(found).toBe(refused);
  });
});
