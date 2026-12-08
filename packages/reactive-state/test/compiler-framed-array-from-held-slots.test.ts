import { isCallExpression, isExpressionStatement, isSpreadElement } from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { framedArrayFromHeld } from '../src/compiler/framed-array-from-results.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

// The module keeps its own answers; the elements the readers test for a spread are counted.
vi.mock(import('typescript/ast'), { spy: true });

/**
 * The reader of every mapped result of a finite `Array.from` finds which element is the first
 * spread once for the call, not once for each slot it reads: a slot before the first spread is the
 * element at its place, one after it any element from the spread on, and that position is a fact
 * of the call. Counting the tests for a spread, the work grows with the elements, not with their
 * square (a table of three thousand records spent most of a second in the scans).
 */

/** The spread tests made, and the values held, reading every slot of an `Array.from` call. */
function read(source: string): { readonly tests: number; readonly held: readonly string[] } {
  using api = openTypeScript();
  using parsed = parseModule(api, 'held.ts', source);
  const last = parsed.sourceFile.statements.at(-1);
  assert(last !== undefined && isExpressionStatement(last));
  const { expression } = last;
  assert(isCallExpression(expression), 'Expected an Array.from call.');
  const held: string[] = [];
  vi.mocked(isSpreadElement).mockClear();
  framedArrayFromHeld(expression, undefined, (value) => {
    held.push(value.getText(parsed.sourceFile));
  });
  return { tests: vi.mocked(isSpreadElement).mock.calls.length, held };
}

function records(count: number): string {
  return Array.from({ length: count }, (_value, at) => `{ id: ${String(at)} }`).join(', ');
}

describe('the held results of Array.from over a literal', () => {
  it('finds the first spread once for the whole call, not once per slot', () => {
    const small = read(`Array.from([${records(40)}], (value) => value);`);
    const large = read(`Array.from([${records(160)}], (value) => value);`);

    expect(small.held).toHaveLength(40);
    expect(large.held).toHaveLength(160);
    // Four times the elements: linear work is about four times the tests, quadratic sixteen.
    expect(large.tests).toBeLessThan(small.tests * 8);
  });

  it('holds the element at its place before the first spread and every candidate after it (pin)', () => {
    const { held } = read(
      'const rest = [{ id: 1 }]; Array.from([{ id: 0 }, ...rest, { id: 2 }], (value) => value);',
    );

    expect(held).toStrictEqual(['{ id: 0 }', '...rest', '{ id: 2 }', '...rest', '{ id: 2 }']);
  });

  it('holds each element at its place where nothing is spread (pin)', () => {
    const { held } = read('Array.from([{ id: 0 }, { id: 1 }, { id: 2 }], (value) => value);');

    expect(held).toStrictEqual(['{ id: 0 }', '{ id: 1 }', '{ id: 2 }']);
  });
});
