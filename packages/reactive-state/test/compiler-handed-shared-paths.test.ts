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

/** `read`, then `levels` helpers that each call the one before twice with their formal. */
function diamond(levels: number): string {
  const lines = ['function read(x){x.rows.forEach(r=>r.id);}'];
  for (let level = 1; level <= levels; level += 1) {
    const before = level === 1 ? 'read' : `level${String(level - 1)}`;
    lines.push(`function level${String(level)}(x){${before}(x);${before}(x);}`);
  }
  lines.push(`level${String(levels)}({rows:[]});`);
  return lines.join('');
}

// A walk of what a formal may hold meets the same name by more than one way when the helper is
// called twice with one alias, or by a diamond of helpers: that is not a cycle, which is a name
// the walk is still inside.
describe('callback receivers reached by more than one way to the same name', () => {
  it.each([
    [
      'function read(options){options.rows.forEach(r=>r.id);} function outer(options){const alias=options;read(alias);read(alias);} outer({rows:[]});',
      false,
    ],
    [
      'function read(options){options.rows.forEach(r=>r.id);} function outer(options){const alias=options;read(alias);read(alias);read(alias);} outer({rows:[]});',
      false,
    ],
    [
      'function read(options){const {rows}=options; rows.forEach(r=>r.id);} function outer(options){const alias=options;read(alias);read(alias);} outer({rows:[]});',
      false,
    ],
    [
      'function read(x){x.rows.forEach(r=>r.id);} function outer(options){const alias=options;read(alias.a);read(alias.b);} outer({a:{rows:[]},b:{rows:[]}});',
      false,
    ],
    [
      'function read(options){options.rows.forEach(r=>r.id);} function outer(options){const alias=options;const again=alias;read(alias);read(again);} outer({rows:[]});',
      false,
    ],
    // What either way reaches still decides.
    [
      'function read(options){options.rows.forEach(r=>r.id);} function outer(options){const alias=options;read(alias);read(alias);} outer({rows:custom});',
      true,
    ],
    [
      'function read(options){options.rows.forEach(r=>r.id++);} function outer(options){const alias=options;read(alias);read(alias);} outer({rows:[]});',
      true,
    ],
    [
      'function read(x){x.rows.forEach(r=>r.id);} function outer(options){const alias=options;read(alias.a);read(alias.b);} outer({a:{rows:[]},b:{rows:custom}});',
      true,
    ],
    // A name handed its own member is still a cycle.
    [
      'function read(options){options.rows.forEach(r=>r.id); read(options.next);} function outer(options){const alias=options;read(alias);read(alias);} outer({rows:[],next:{rows:[]}});',
      true,
    ],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten(source)).toBe(expected);
  });

  it('reads a diamond of helpers that each call the one before twice in time that grows with the helpers', () => {
    const start = performance.now();
    const written = readWritten(diamond(24));
    const ms = performance.now() - start;

    expect(written).toBe(false);
    expect(ms).toBeLessThan(5000);
  });

  it('reads a diamond of helpers that hand a custom iterable at the bottom as written', () => {
    const source = diamond(8).replace('level8({rows:[]});', 'level8({rows:custom});');

    expect(readWritten(source)).toBe(true);
  });
});
