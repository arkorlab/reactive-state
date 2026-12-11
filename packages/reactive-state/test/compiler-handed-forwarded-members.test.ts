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

// A helper that answers a member of its formal, called with a formal of the function the walk
// reads, hands that member of what the formal is handed: `rowsOf(options)` is `options.rows` of the
// actuals of `read`, so a plain array there is read-only through the helper.
describe('callback receivers that are members of a forwarded formal', () => {
  it.each([
    [
      'const rowsOf=(o)=>o.rows; function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:[]});',
      false,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:[]});',
      false,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).filter(x=>true).map(x=>x.id);} read({rows:[]});',
      false,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){const rows=rowsOf(options); rows.forEach(r=>r.id);} read({rows:[]});',
      false,
    ],
    [
      'function rowsOf(o){return o.a.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({a:{rows:[]}});',
      false,
    ],
    [
      'function rowsOf(o){return o["rows"];} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:[]});',
      false,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options.inner).forEach(r=>r.id);} read({inner:{rows:[]}});',
      false,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:flag?[]:[{id:1}]});',
      false,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:[]}); read({rows:[{id:1}]});',
      false,
    ],
    // What the actual holds at the member still decides.
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:{forEach(){this.changed=true;}}});',
      true,
    ],
    [
      'const rowsOf=(o)=>o.rows; function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:{forEach(){this.changed=true;}}});',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:new Rows()});',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function rowsOf(o){return o.rows;} function read(options){rowsOf(options).filter(x=>true).forEach(r=>r.id);} read({rows:new Rows()});',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:custom});',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read(custom);',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({...custom});',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:[]}); read({rows:custom});',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id++);} read({rows:[{id:1}]});',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){options.rows.forEach=custom; rowsOf(options).forEach(r=>r.id);} read({rows:[]});',
      true,
    ],
    // A formal that is handed its own member again ends the walk, read as written, instead of
    // following the members for ever.
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id); read(options.next);} read({rows:[], next:{rows:[]}});',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id); read(options.next);} read({rows:[], next:custom});',
      true,
    ],
    [
      'function rowsOf(o){return o.rows;} function read(options){rowsOf(options).forEach(r=>r.id); read(options.next);} read(options);',
      true,
    ],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten({ 'app.ts': source })).toBe(expected);
  });

  it.each([
    ['{rows:entries}', false],
    ['{rows:flag?entries:[]}', false],
    ['{rows:unknownRows}', true],
  ] as const)('follows an imported array forwarded as %s', (actual, expected) => {
    const modules = {
      'values.ts': 'export const entries=[{id:1}];',
      'app.ts': [
        "import { entries } from './values.ts';",
        'function rowsOf(o){return o.rows;}',
        'function read(options){rowsOf(options).forEach(x=>x.id);}',
        `read(${actual});`,
      ].join(''),
    };

    expect(readWritten(modules)).toBe(expected);
  });
});
