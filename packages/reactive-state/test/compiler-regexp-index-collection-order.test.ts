import { type Expression, type Node, isRegularExpressionLiteral } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import {
  globalIndexMayReset,
  prepareRegExpIndices,
  regExpDispatchOpaque,
  withoutRegExpIndices,
} from '../src/compiler/native-regexp-indices.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A source-written nonzero index on a literal the compile reads as one pattern. */
const SOURCE = '(/./g).lastIndex = 5; export const kept = /./g;';

function prepared(): {
  readonly reading: WriteReading;
  readonly written: Expression;
  readonly [Symbol.dispose]: () => void;
} {
  const api = openTypeScript();
  const parsed = parseModule(api, 'fixture.ts', SOURCE);
  const patterns: Expression[] = [];
  const visit = (node: Node): void => {
    if (isRegularExpressionLiteral(node)) patterns.push(node);
    node.forEachChild(visit);
  };
  parsed.sourceFile.forEachChild(visit);
  const reading: WriteReading = {
    parse: () => parsed.sourceFile,
    targetOf: (specifier) => specifier,
    commits: () => false,
  };
  prepareRegExpIndices(['fixture.ts'], reading);
  const written = patterns[0];
  if (written === undefined) throw new Error('fixture has no pattern');
  return {
    reading,
    written,
    [Symbol.dispose]() {
      parsed[Symbol.dispose]();
      api[Symbol.dispose]();
    },
  };
}

/**
 * The write-index collection of the compile runs inside `withoutRegExpIndices`, as the eager
 * collection of #492 did, so its answer does not depend on whether an earlier query built the
 * pattern-index effects.
 */
describe('object-input write collection beside the lazy pattern index', () => {
  it('reads the source-written index effect once the index is built', () => {
    using fixture = prepared();

    expect(globalIndexMayReset(fixture.written, fixture.reading)).toBe(true);
  });

  it('collects blind when no earlier query built the index', () => {
    using fixture = prepared();
    const { reading, written } = fixture;

    expect(withoutRegExpIndices(reading, () => globalIndexMayReset(written, reading))).toBe(false);
    expect(globalIndexMayReset(written, reading)).toBe(true);
  });

  it('collects blind after an earlier query built the index, and keeps the built index', () => {
    using fixture = prepared();
    const { reading, written } = fixture;

    expect(globalIndexMayReset(written, reading)).toBe(true);

    const collected = withoutRegExpIndices(reading, () => {
      const reset = globalIndexMayReset(written, reading);
      const opaque = regExpDispatchOpaque('*', reading);
      return [reset, opaque];
    });

    expect(collected).toStrictEqual([false, false]);
    expect(globalIndexMayReset(written, reading)).toBe(true);
  });

  it('restores the built index when the collection throws', () => {
    using fixture = prepared();
    const { reading, written } = fixture;

    expect(globalIndexMayReset(written, reading)).toBe(true);

    expect(() => {
      return withoutRegExpIndices(reading, () => {
        throw new Error('collection failed');
      });
    }).toThrow('collection failed');
    expect(globalIndexMayReset(written, reading)).toBe(true);
  });
});
