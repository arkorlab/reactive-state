import path from 'node:path';

import { type SourceFile, isFunctionDeclaration } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';

/** Whether `read`, a function of `app.ts`, may write the first actual a call hands it, read as a module write reads it. */
function readWritten(source: string): boolean {
  using api = openTypeScript();
  using resources = new DisposableStack();
  const files = new Map<string, SourceFile>([
    [path.resolve('app.ts'), resources.use(parseModule(api, 'app.ts', source)).sourceFile],
  ]);
  const reading: WriteReading = {
    parse: (name) => {
      const file = files.get(path.resolve(name));
      assert.ok(file, name);
      return file;
    },
    targetOf: (specifier, from) =>
      specifier.startsWith('./') ? path.resolve(path.dirname(from), specifier) : undefined,
    commits: () => false,
    files: [...files.keys()],
  };
  const fn = reading
    .parse('app.ts')
    .statements.find((one) => isFunctionDeclaration(one) && one.name?.text === 'read');
  assert.ok(fn);
  return formalsWritten(fn, handedCallees(reading, reading.files)).positions.has(0);
}

/**
 * Objects that each hold the one below at two fields (`L1={a:L0,b:L0}`), and `levels` helpers that
 * each hand the one before both fields: the walk reaches the same object by every sequence of
 * fields, which is one more than twice as many sequences at each level.
 */
function sharedTree(levels: number): string {
  const lines = ['const L0={rows:[]};'];
  for (let level = 1; level <= levels; level += 1)
    lines.push(`const L${String(level)}={a:L${String(level - 1)},b:L${String(level - 1)}};`);
  lines.push('function read(x){x.rows.forEach(r=>r.id);}');
  for (let level = 1; level <= levels; level += 1) {
    const before = level === 1 ? 'read' : `level${String(level - 1)}`;
    lines.push(`function level${String(level)}(o){${before}(o.a);${before}(o.b);}`);
  }
  lines.push(`level${String(levels)}(L${String(levels)});`);
  return lines.join('');
}

// Which field a helper is handed makes a path of its own, and the paths of two fields that hold
// the same object are two to the walk, so the walk is bounded by how many paths it reads: past
// that it ends as written, the answer for what it cannot read.
describe('callback receivers reached by every sequence of fields through shared objects', () => {
  it.each([2, 6, 8])(
    'reads %i levels of helpers that hand two fields of shared objects',
    (levels) => {
      expect(readWritten(sharedTree(levels))).toBe(false);
    },
  );

  it('ends a walk over twenty-four such levels, as written, in time that does not grow with them', () => {
    const start = performance.now();
    const written = readWritten(sharedTree(24));
    const ms = performance.now() - start;

    expect(written).toBe(true);
    expect(ms).toBeLessThan(5000);
  });

  it('reads the custom iterable at the bottom of such levels as written', () => {
    expect(
      readWritten(sharedTree(6).replace('const L0={rows:[]};', 'const L0={rows:custom};')),
    ).toBe(true);
  });
});
