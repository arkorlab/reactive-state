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

// A receiver that a literal holds under the key a pattern or a member reads is what that key holds
// in the literal: the formal it stores is read as the receiver, whatever its caller hands.
describe('callback receivers that are members of a literal', () => {
  it.each([
    [
      'function read(input){const {rows}={rows:input}; rows.forEach(row=>row.id);} read([]);',
      false,
    ],
    [
      'function read(input){const {rows=[]}={rows:input}; rows.forEach(row=>row.id);} read([]);',
      false,
    ],
    [
      'function read(input){const {list:rows}={list:input}; rows.map(row=>row.id);} read([]);',
      false,
    ],
    [
      'function read(input){const {a:{rows}}={a:{rows:input}}; rows.forEach(row=>row.id);} read([]);',
      false,
    ],
    ['function read(input){const [rows]=[input]; rows.forEach(row=>row.id);} read([]);', false],
    [
      'function read(input){const {rows}={rows:input}; rows.filter(x=>true).map(x=>x.id);} read([]);',
      false,
    ],
    [
      'function read(input){const {rows}={rows:input}; (rows??[]).forEach(row=>row.id);} read([]);',
      false,
    ],
    [
      'function read(input){const rows={rows:input}.rows; rows.forEach(row=>row.id);} read([]);',
      false,
    ],
    ['function read(input){({rows:input}).rows.forEach(row=>row.id);} read([]);', false],
    [
      'function read(input){const {rows}={rows:{items:input}.items}; rows.forEach(row=>row.id);} read([]);',
      false,
    ],
    [
      'function read(input){const {rows}={rows:input, other:custom}; rows.forEach(row=>row.id);} read([]);',
      false,
    ],
    [
      'function read(input){const {rows}={...custom, rows:input}; rows.forEach(row=>row.id);} read([]);',
      false,
    ],
    // What the formal is handed still decides.
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function read(input){const {rows}={rows:input}; rows.forEach(row=>row.id);} read(new Rows());',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function read(input){const {rows}={rows:input}; rows.filter(x=>true).forEach(row=>row.id);} read(new Rows());',
      true,
    ],
    [
      'function read(input){const {rows}={rows:input}; rows.forEach(row=>row.id);} read({forEach(){this.changed=true;}});',
      true,
    ],
    [
      'function read(input){const {rows}={rows:input}; rows.forEach(row=>row.id);} read(custom);',
      true,
    ],
    [
      'function read(input){const rows={rows:input}.rows; rows.forEach(row=>row.id);} read(custom);',
      true,
    ],
    ['function read(input){({rows:input}).rows.forEach(row=>row.id);} read(custom);', true],
    [
      'function read(input){const {rows}={rows:input}; rows.forEach(row=>row.id++);} read([{id:1}]);',
      true,
    ],
    // A member the compile cannot read stays an unknown receiver.
    [
      'function read(input){const {rows}={rows:input, ...custom}; rows.forEach(row=>row.id);} read([]);',
      true,
    ],
    [
      'function read(input){const {rows}={get rows(){return input;}}; rows.forEach(row=>row.id);} read([]);',
      true,
    ],
    [
      'function read(input){const {rows}={[key]:input}; rows.forEach(row=>row.id);} read([]);',
      true,
    ],
    [
      'function read(input){const {rows}={rows:input}; rows.forEach=custom; rows.forEach(row=>row.id);} read([]);',
      true,
    ],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten({ 'app.ts': source })).toBe(expected);
  });

  it.each([
    ['entries', false],
    ['flag ? entries : []', false],
    ['unknownRows', true],
  ] as const)('follows an imported array handed as %s through a literal', (actual, expected) => {
    const modules = {
      'values.ts': 'export const entries=[{id:1}];',
      'app.ts': [
        "import { entries } from './values.ts';",
        'function read(input){const {rows}={rows:input};rows.forEach(x=>x.id);}',
        `read(${actual});`,
      ].join(''),
    };

    expect(readWritten(modules)).toBe(expected);
  });
});
