import {
  type Expression,
  type Node,
  isCallExpression,
  isExpressionStatement,
  isRegularExpressionLiteral,
} from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import {
  globalIndexMayReset,
  prepareRegExpIndices,
  regExpDispatchOpaque,
  withoutRegExpIndices,
} from '../src/compiler/native-regexp-indices.ts';
import { nativeRegExpTargets } from '../src/compiler/native-regexp-invocations.ts';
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

describe('retained patterns passed through constructor spreads and borrowed receivers', () => {
  it.each([
    ['new Handler(...[pattern]);', true],
    ['const list = [pattern]; new Handler(...list);', true],
    ['new Handler(pattern);', true],
    ['new Handler(...[{}]);', false],
    ['new RegExp(...[pattern]);', false],
  ] as const)('reads the effect of %s', (operation, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'pattern-construction.ts',
      `const pattern = /x/g; ${operation}`,
    );
    let source: Expression | undefined;
    const find = (node: Node): void => {
      if (isRegularExpressionLiteral(node)) source = node;
      node.forEachChild(find);
    };
    find(parsed.sourceFile);
    assert.ok(source);
    const reading: WriteReading = {
      parse: () => parsed.sourceFile,
      targetOf: () => {
        /* This fixture contains one module without imports. */
      },
      commits: () => false,
    };
    prepareRegExpIndices([parsed.sourceFile.fileName], reading);

    expect(globalIndexMayReset(source, reading)).toBe(expected);
  });

  it.each([
    ['Reflect.apply(RegExp.prototype.test, rx, [text]);', ['test']],
    ['const run = Reflect.apply; run(RegExp.prototype.test, rx, [text]);', ['test']],
    ['const { apply: run } = Reflect; run(RegExp.prototype.exec, rx, [text]);', ['exec']],
    ['const run = custom.apply; run(RegExp.prototype.test, rx, [text]);', []],
  ] as const)('resolves the receiver in %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'borrowed-pattern.ts', code);
    const at = parsed.sourceFile.statements.at(-1);
    assert.ok(at && isExpressionStatement(at) && isCallExpression(at.expression));
    const reading: WriteReading = {
      parse: () => parsed.sourceFile,
      targetOf: () => {
        /* This fixture contains one module without imports. */
      },
      commits: () => false,
    };

    expect(nativeRegExpTargets(at.expression, reading).map(({ method }) => method)).toStrictEqual(
      expected,
    );
  });
});
