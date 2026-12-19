import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { modulePropertyReads } from '../src/compiler/client-property-reads.ts';
import { Modules } from '../src/compiler/modules.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';

describe('client JSX elements that carry projected properties', () => {
  let directory: string;
  let api: ReturnType<typeof openTypeScript>;

  beforeAll(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'reactive-jsx-props-'));
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
    rmSync(directory, { force: true, recursive: true });
  });

  function plan(body: string, wrapper = '') {
    const file = path.join(directory, 'view.tsx');
    writeFileSync(
      file,
      [
        "'use client';",
        'function Label({data}) { return <b>{data.title}</b> }',
        wrapper,
        `export function View({row}) {${body}}`,
      ].join('\n'),
    );
    using modules = new Modules(api, directory);
    return modulePropertyReads(modules, file, 'View');
  }

  it.each([
    ['a local element', 'const label=<Label data={row}/>; return label.props.data.subtitle;'],
    [
      'a nested closure',
      'const label=()=><Label data={row}/>; return label().props.data.subtitle;',
    ],
    [
      'a getter',
      'const box={get label(){ return <Label data={row}/> }}; return box.label.props.data.subtitle;',
    ],
    [
      'an inspected child',
      'return <Wrapper><Label data={row}/></Wrapper>;',
      'function Wrapper({children}) {return children.props.data.subtitle}',
    ],
    [
      'an inspected descendant',
      'return <Wrapper><div><Label data={row}/></div></Wrapper>;',
      'function Wrapper(props) {return props.children.props.children.props.data.subtitle}',
    ],
    [
      'a props method',
      'return <Wrapper inspect={function(){return this.children.props.data.subtitle}}><Label data={row}/></Wrapper>;',
      'function Wrapper(props) {return props.inspect()}',
    ],
    [
      'a typed receiver',
      'return <Wrapper><Label data={row}/></Wrapper>;',
      'function Wrapper(this: void, {children}) {return children.props.data.subtitle}',
    ],
    [
      'a named JSX prop',
      'return <Wrapper content={<Label data={row}/>}/>;',
      'function Wrapper({content}) {return content.props.data.subtitle}',
    ],
    ['an unknown wrapper', 'return <ThirdParty><Label data={row}/></ThirdParty>;'],
  ])('retains the full object for %s', (_case, body, wrapper?: string) => {
    expect(plan(body, wrapper)).not.toHaveProperty('row');
  });

  it('follows ordinary uses through host children, both forms of wrapper, and a reassigned local', () => {
    const wrappers = [
      'function Outer({children,...rest}) {return <section {...rest}>{children}</section>}',
      'function Inner(props) {return <div {...props} className={cx(props.className)}/>}',
    ].join('\n');
    const body =
      'let label=<Label data={row}/>; if(empty) label=null; return <Outer><Inner><main>{label}</main></Inner></Outer>;';

    expect(plan(body, wrappers)).toStrictEqual({ row: [['title']] });
  });
});
