import type { Node } from 'typescript/ast';
import { describe, expect, it, vi } from 'vitest';

import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * One copy of arrays that are each assigned to, behind an array that a known append keeps from
 * expanding: the flatMap source's spreads are each checked for the writes the compile does not follow.
 */
function oneCopy(count: number): string {
  const range = Array.from({ length: count }, (_value, at) => at);
  const arrays = range.map((at) => `const a${at}=["a"]; a${at}[0]="b";`).join(' ');
  const spreads = range.map((at) => `...a${at}`).join(',');
  const copy = `const copied=[...input,${spreads}]; return String(copied.flatMap((_v,_i,arr)=>arr)[0]);`;
  return `function frames(error:Error){const input=["x"]; input.push("y"); ${arrays} ${copy}}`;
}

/**
 * The same copy, read before calls that spread a tuple of their own: none of them can write an
 * array the read goes by, and each of them costs the walk its spread arguments need once.
 */
function laterCalls(count: number): string {
  const calls = Array.from(
    { length: count },
    (_value, at) => `const t${at}=[1,2]; format(...t${at});`,
  );
  const read = 'const found=String(copied.flatMap((_v,_i,arr)=>arr)[0]);';
  return `declare function format(...a:unknown[]):void; function frames(error:Error){const input=["x"]; input.push("y"); const a0=["a"]; a0[0]="b"; const copied=[...input,...a0]; ${read} ${calls.join(' ')} return found;}`;
}

/** The walks of the whole file the compile makes, and whether it refuses any read, over every node. */
function compile(source: string): { walks: number; refused: boolean } {
  using api = openTypeScript();
  using parsed = parseModule(api, 'spread-candidate-scan.ts', source);
  // Every walk of the file begins at its source file, whose children it asks for once.
  const walks = vi.spyOn(parsed.sourceFile, 'forEachChild');
  const pending: Node[] = [parsed.sourceFile];
  let refused = false;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (framedRead(node) !== undefined) refused = true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return { walks: walks.mock.calls.length, refused };
}

/**
 * What the file holds that may write an array is found once for the file, however many arrays a
 * flatMap copy spreads, so that the compile work does not grow with the spreads times the file's size.
 */
describe('the file walks a flatMap copy of spread arrays makes', () => {
  it('does not walk the file again for each array one copy spreads', () => {
    const few = compile(oneCopy(25));
    const many = compile(oneCopy(100));

    expect(few.walks).toBeGreaterThan(1);
    expect(many.walks).toBeLessThanOrEqual(few.walks);
  });

  it('does not work out the calls that come after the read of the copy', () => {
    const few = compile(laterCalls(25));
    const many = compile(laterCalls(100));

    // The spread of each tuple is walked for once by the compile, whatever the copy before it does.
    expect(many.walks - few.walks).toBeLessThanOrEqual(100 - 25);
  });
});

function frame(before: string, after = ''): string {
  const read = 'const found=String(copied.flatMap((_v,_i,arr)=>arr)[2]);';
  return `function frames(error:Error){const input=["x"]; input.push("y"); const tail=["a"]; ${before} ${read} ${after} return found;}`;
}

/** What a native object mutator writes is told by where it is, relative to the copy that spreads the array. */
describe('the native object mutators a flatMap copy of spread arrays is checked against', () => {
  it.each([
    {
      id: 'written before the copy',
      source: frame('Object.assign(tail,{0:error}); const copied=[...input,...tail];'),
      refused: true,
    },
    {
      id: 'written between two copies, the later one spread',
      source: frame(
        'const early=[...tail]; Object.assign(tail,{0:error}); const copied=[...input,...tail,...early];',
      ),
      refused: true,
    },
    {
      id: 'written after the copy is read',
      source: frame('const copied=[...input,...tail];', 'Object.assign(tail,{0:error});'),
      refused: false,
    },
    {
      id: 'written by a helper that runs before the copy',
      source: frame(
        'function add(list:unknown[]){Object.assign(list,{0:error});} add(tail); const copied=[...input,...tail];',
      ),
      refused: true,
    },
    {
      id: 'written by a helper that never runs',
      source: frame(
        'function add(list:unknown[]){Object.assign(list,{0:error});} const copied=[...input,...tail];',
      ),
      refused: false,
    },
    {
      id: 'written to another array',
      source: frame(
        'const other=["b"]; Object.assign(other,{0:error}); const copied=[...input,...tail];',
      ),
      refused: false,
    },
  ])('$id', ({ source, refused }) => {
    expect(compile(source).refused).toBe(refused);
  });
});
