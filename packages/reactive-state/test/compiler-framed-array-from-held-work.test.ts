import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { framedArrayFromHeld } from '../src/compiler/framed-array-from-results.ts';
import { framedQuietOperand } from '../src/compiler/framed-quiet-operands.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

// The module keeps its own answers; the operands the proof of a call's arguments reads are counted.
vi.mock(import('../src/compiler/framed-quiet-operands.ts'), { spy: true });

/**
 * The reader of every mapped result of a finite `Array.from` proves the call's arguments quiet once
 * for the call, not once per element: the proof does not depend on the slot read. Counting the
 * operands it reads, the work grows with the elements, not with their square (a table of four
 * hundred records took half a second to read, eight hundred nearly two, sixteen hundred ten).
 */

/** The operands the proof reads, and the values held, reading every slot of an `Array.from` call. */
function read(source: string): { readonly operands: number; readonly held: readonly string[] } {
  using api = openTypeScript();
  using parsed = parseModule(api, 'held.ts', source);
  const last = parsed.sourceFile.statements.at(-1);
  assert(last !== undefined && isExpressionStatement(last));
  const { expression } = last;
  assert(isCallExpression(expression), 'Expected an Array.from call.');
  const held: string[] = [];
  vi.mocked(framedQuietOperand).mockClear();
  framedArrayFromHeld(expression, undefined, (value) => {
    held.push(value.getText(parsed.sourceFile));
  });
  return { operands: vi.mocked(framedQuietOperand).mock.calls.length, held };
}

function records(count: number): string {
  return Array.from({ length: count }, (_value, at) => `{ id: ${String(at)} }`).join(', ');
}

describe('the held results of Array.from over a literal', () => {
  it('reads the operands once for the whole call, not once per slot', () => {
    const small = read(`Array.from([${records(40)}], (value) => value);`);
    const large = read(`Array.from([${records(160)}], (value) => value);`);

    expect(small.held).toHaveLength(40);
    expect(large.held).toHaveLength(160);
    // Four times the elements: linear work is about four times the operands, quadratic sixteen.
    expect(large.operands).toBeLessThan(small.operands * 8);
  });

  it('still holds each slot of a mapper that changes it (pin)', () => {
    const { held } = read(`Array.from([${records(3)}], (value) => ({ ...value }));`);

    expect(held).toStrictEqual(['({ ...value })', '({ ...value })', '({ ...value })']);
  });

  it('still holds nothing where an argument is not quiet (pin)', () => {
    const { held } = read(`Array.from([${records(3)}], (value) => value, work());`);

    expect(held).toStrictEqual([]);
  });
});
