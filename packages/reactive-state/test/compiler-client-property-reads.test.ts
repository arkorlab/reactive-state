import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { modulePropertyReads } from '../src/compiler/client-property-reads.ts';
import { Modules } from '../src/compiler/modules.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';

describe('the JSON properties read by a client module', () => {
  let directory: string;
  let api: ReturnType<typeof openTypeScript>;

  beforeAll(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'reactive-property-reads-'));
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
    rmSync(directory, { force: true, recursive: true });
  });

  function plan(body: string, helpers = '') {
    const file = path.join(directory, 'view.tsx');
    writeFileSync(
      file,
      `'use client';\n${helpers}\nexport function View({ row, rows }) { ${body} }`,
    );
    using modules = new Modules(api, directory);
    return modulePropertyReads(modules, file, 'View');
  }

  it('retains aliases, nullable paths and later event reads', () => {
    const actual = plan(
      'const alias = row; return <button onClick={() => save(alias.meta?.id)}>{alias.name}</button>;',
    );

    expect(actual['row']).toHaveLength(2);
    expect(actual['row']).toContainEqual(['name']);
    expect(actual['row']).toContainEqual(['meta', 'id']);
  });

  it('keeps the union of fields of sliced, filtered and indexed elements', () => {
    const actual = plan(
      "const xs = rows.slice(0, 3).filter(x => x.enabled); return <>{rows[0].id}{xs['0'].title}</>;",
    );

    expect(actual['rows']).toHaveLength(3);

    for (const name of ['id', 'enabled', 'title'])
      expect(actual['rows']).toContainEqual([null, name]);
  });

  it('follows source-owned JSX exports and object literals passed to helpers', () => {
    const actual = plan(
      'return <Child value={row} />;',
      [
        'function Child({value}) { return <span>{label({payload:value.meta})}{value.name}</span>; }',
        'function label({payload}) { return payload.id; }',
      ].join('\n'),
    );

    expect(actual['row']).toHaveLength(2);
    expect(actual['row']).toContainEqual(['name']);
    expect(actual['row']).toContainEqual(['meta', 'id']);
  });

  it('widens an opaque subtree while keeping fixed reads of its sibling', () => {
    const actual = plan('return <>{opaque(row.result)}{row.owner.name}</>;');

    expect(actual['row']).toHaveLength(2);
    expect(actual['row']).toContainEqual(['result']);
    expect(actual['row']).toContainEqual(['owner', 'name']);
  });

  it('widens a path that exceeds the emitted depth limit', () => {
    const source = `return <span>{row${'.next'.repeat(40)}.value}</span>;`;

    expect(plan(source)).not.toHaveProperty('row');
  });

  it.each([
    [
      'an element returned by a helper',
      'const element = make(row); return <>{row.id}{element.props.value.hidden}</>;',
      'function make(value){return <Box value={value} />} function Box({value}){return value.id}',
    ],
    [
      'a computed numeric object key',
      "const box={'0':row}; return <>{row.id}{box[0].hidden}</>;",
      '',
    ],
    [
      'a receiver held by a data property',
      'const box={payload:row,slice:show}; return <>{row.id}{box.slice()}</>;',
      'function show(){return this.payload.hidden;}',
    ],
    [
      'a JSX props method receiver',
      'return <><Box value={row} slice={show}/>{row.id}</>;',
      'function Box(props){return props.slice();} function show(){return this.value.hidden;}',
    ],
    [
      'an observable prototype lookup',
      'return <>{row.id}</>;',
      'Array.prototype.map = replacement;',
    ],
    ['an opaque call', 'return <>{row.id}{opaque(row)}</>;', ''],
    ['a dynamic member', 'return <>{row.id}{row[which]}</>;', ''],
    ['iteration over keys', 'return <>{row.id}{Object.keys(row)}</>;', ''],
    ['a rest binding', 'const {id, ...more} = row; return <>{id}{more.size}</>;', ''],
    ['an implicit owner', 'return <>{row.id}{arguments[0].row.label}</>;', ''],
    [
      'an accessor receiver',
      'const box={row, get title(){return this.row.hidden}}; return <>{row.id}{box.title}</>;',
      '',
    ],
    [
      'an intrinsic with a lexical namesake',
      'return <button value={row} />;',
      'function button({value}) { return value.id; }',
    ],
    [
      'a special React prop',
      'return <Child ref={row} />;',
      'function Child({ref}) { return ref.id; }',
    ],
    [
      'an erased parameter',
      'return <>{row.id}{label(row)}</>;',
      'function label(this:void,r){ return r.hidden; }',
    ],
    [
      'a helper shadowed by a local parameter',
      'return <>{row.id}{[1].map((label)=>label(row))}</>;',
      'function label(r){return r.visible;}',
    ],
  ])('keeps the complete record for %s', (_label, source, helpers) => {
    expect(plan(source, helpers)).not.toHaveProperty('row');
  });
});
