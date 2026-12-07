import path from 'node:path';

import { type SourceFile, isFunctionDeclaration } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';

/** Whether `read`, a function of `app.ts`, may write the first actual a call hands it, read as a module write reads it. */
function readWritten(modules: Readonly<Record<string, string>>): boolean {
  using api = openTypeScript();
  using resources = new DisposableStack();
  const files = new Map<string, SourceFile>();
  for (const [name, source] of Object.entries(modules))
    files.set(path.resolve(name), resources.use(parseModule(api, name, source)).sourceFile);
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

const ROWS = 'class Rows extends Array{forEach(){this.changed=true;}} ';
const SAME = 'function same(x){return x;} ';
const EITHER = 'function either(a,b){return a ?? b;} ';

// A helper that the walk follows through a copy more than once hands its formal the arguments of
// every call, not only of the one the walk met first: a writing `forEach` that one call hands in
// reaches the receiver whichever call is read first.
describe('callback receivers that are answers of a helper called more than once', () => {
  it.each([
    [
      `${ROWS}${SAME}function read(rows){same(same(rows) ?? []).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}${SAME}function read(rows){same(same(rows) || []).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}${SAME}function read(rows){same(same(rows) ?? []).filter(r=>true).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}${SAME}function read(rows){same(same(same(rows)) ?? []).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}const same=(x)=>x; function read(rows){same(same(rows) ?? []).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${SAME}function read(rows){same(same(rows) ?? []).forEach(r=>r.id);} read({forEach(){this.changed=true;}});`,
      true,
    ],
    [`${SAME}function read(rows){same(same(rows) ?? []).forEach(r=>r.id);} read(custom);`, true],
    [
      `${ROWS}${SAME}${EITHER}function read(rows){either(same(rows), same([])).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}${SAME}${EITHER}function read(rows){either(same(rows), same([])).filter(r=>true).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}const same=(x)=>x; const either=(a,b)=>a ?? b; function read(rows){either(same(rows), same([])).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}${SAME}${EITHER}function read(rows){either(same([]), same(rows)).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    [
      `${ROWS}${SAME}function read(rows){same(flag ? same(rows) : []).forEach(r=>r.id);} read(new Rows());`,
      true,
    ],
    // The controls: plain arrays are read-only through every call, and a callback that writes still writes.
    [`${SAME}function read(rows){same(same(rows) ?? []).forEach(r=>r.id);} read([]);`, false],
    [
      `${SAME}function read(rows){same(same(same(rows)) ?? []).filter(r=>true).forEach(r=>r.id);} read([]);`,
      false,
    ],
    [
      `${SAME}${EITHER}function read(rows){either(same(rows), same([])).forEach(r=>r.id);} read([]);`,
      false,
    ],
    [
      `const same=(x)=>x; const either=(a,b)=>a ?? b; function read(rows){either(same(rows), same([])).forEach(r=>r.id);} read([]);`,
      false,
    ],
    [`${SAME}function read(rows){same(flag ? same(rows) : []).forEach(r=>r.id);} read([]);`, false],
    [
      `${SAME}function read(rows){same(same(rows) ?? []).forEach(r=>r.id++);} read([{id:1}]);`,
      true,
    ],
    // A helper that only calls itself answers nothing the walk can follow, and the walk ends.
    [
      'function loop(x){return loop(x);} function read(rows){loop(loop(rows) ?? []).forEach(r=>r.id);} read([]);',
      false,
    ],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten({ 'app.ts': source })).toBe(expected);
  });

  it.each([
    ['new Rows()', true],
    ['[]', false],
  ] as const)(
    'follows an imported value handed as %s through the helper twice',
    (actual, expected) => {
      const modules = {
        'values.ts': `${ROWS}export const entries=${actual};`,
        'app.ts': `import { entries } from './values.ts'; ${SAME}function read(rows){same(same(rows) ?? []).forEach(r=>r.id);} read(entries);`,
      };

      expect(readWritten(modules)).toBe(expected);
    },
  );
});
