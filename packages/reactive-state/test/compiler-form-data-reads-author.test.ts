import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly identity: boolean;
  readonly holder?: string;
  readonly expectedPrivate?: boolean;
}

const FILE =
  "export function holder() {} holder.file = Object.assign(new File(['x'], 'holder.txt', { lastModified: 0 }), { current: '' });";
const BLOB =
  "export function holder() {} holder.file = Object.assign(new Blob(['x']), { current: '' });";
const FORM = "const form=new FormData();form.append('file',holder.file);";
const BOXED =
  "const file=Object.assign(new File(['y'],'fresh.txt',{lastModified:0}),{box:holder.file});const form=new FormData();form.append('file',file);";

/** Native FormData keeps a File it is given without a file name: its reads answer that File. */
const CASES: readonly Case[] = [
  {
    name: 'reported get',
    body: `${FORM}const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'reported getAll',
    body: `${FORM}const result=form.getAll('file')[0] as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'getAll unknown index',
    body: `${FORM}const index=id.length%1;const result=form.getAll('file')[index] as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'getAll destructuring',
    body: `${FORM}const [first]=form.getAll('file');const result=first as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'set',
    body: "const form=new FormData();form.set('file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'entries destructuring',
    body: `${FORM}const [[,value]]=form.entries();const result=value as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'values destructuring',
    body: `${FORM}const [value]=form.values();const result=value as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'form destructuring',
    body: `${FORM}const [[,value]]=form;const result=value as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'forEach callback',
    body: `${FORM}let result:unknown;form.forEach((value)=>{(value as typeof holder.file).current=id;result=value;});`,
    changed: true,
    identity: true,
  },
  {
    name: 'entries next value',
    body: `${FORM}const result=form.entries().next().value![1] as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'values spread',
    body: `${FORM}const result=[...form.values()][0] as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'getAll Array.from member',
    body: `${BOXED}const result=(Array.from(form.getAll('file'))[0] as typeof file).box;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'values Array.from member',
    body: `${BOXED}const result=(Array.from(form.values())[0] as typeof file).box;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'entries Array.from member',
    body: `${BOXED}const result=(Array.from(form.entries())[0][1] as typeof file).box;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'form Array.from member',
    body: `${BOXED}const result=(Array.from(form)[0][1] as typeof file).box;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'entries next value Array.from member',
    body: `${BOXED}const result=(Array.from(form.entries().next().value!)[1] as typeof file).box;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'let iterator next value member',
    body: `${BOXED}let iterator=form.values();const result=(iterator.next().value as typeof file).box;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'rest callback Array.from member',
    body: `${BOXED}let result:unknown;form.forEach((...args)=>{const value=(Array.from(args)[0] as typeof file).box;value.current=id;result=value;});`,
    changed: true,
    identity: true,
  },
  {
    name: 'tuple unknown slot',
    body: `${FORM}const [tuple]=form;const index=id.length%2;const result=tuple[index] as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'saved alias read',
    body: `${FORM}const saved=form;const result=saved.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'saved alias append',
    body: "const form=new FormData();const saved=form;saved.append('file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'let binding',
    body: "let form=new FormData();form.append('file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'bracket methods',
    body: "const form=new FormData();form['append']('file',holder.file);const result=form['get']('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'borrowed append',
    body: "const form=new FormData();FormData.prototype.append.call(form,'file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'reflected append',
    body: "const form=new FormData();Reflect.apply(FormData.prototype.append,form,['file',holder.file]);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'conditional alias',
    body: "const form=new FormData();const other=new FormData();const saved=id.length>99?other:form;saved.append('file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'conditional read receiver',
    body: `${FORM}const other=new FormData();const result=(id.length>99?other:form).get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'conditional append receiver',
    body: "const form=new FormData();const other=new FormData();(id.length>99?other:form).append('file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'borrowed get',
    body: `${FORM}const result=FormData.prototype.get.call(form,'file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'reflected get',
    body: `${FORM}const result=Reflect.apply(FormData.prototype.get,form,['file']) as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'assigned construction append',
    body: "let form:FormData;(form=new FormData()).append('file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'undefined file name',
    body: "const form=new FormData();form.append('file',holder.file,undefined);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'selected member',
    body: "const file=Object.assign(new File(['y'],'fresh.txt',{lastModified:0}),{box:holder.file});const form=new FormData();form.append('file',file);const result=(form.get('file') as typeof file).box;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'entry member insertion',
    body: "const outer=Object.assign(new File(['y'],'outer.txt',{lastModified:0}),{box:holder.file});const form=new FormData();form.append('file',outer);form.append('next',(form.get('file') as typeof outer).box);const result=(form.get('file') as typeof outer).box;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'entry read insertion',
    body: "const outer=Object.assign(new File(['y'],'outer.txt',{lastModified:0}),{box:holder.file});const form=new FormData();form.append('file',outer);form.append('next',(form.get('file') as typeof outer).box);const result=form.get('next') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'entry name insertion',
    body: "const form=new FormData();form.append('f',holder.file);form.set('n',(form.get('f') as File).name);const result=form.get('f') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'rest callback',
    body: `${FORM}let result:unknown;form.forEach((...args)=>{(args[0] as typeof holder.file).current=id;result=args[0];});`,
    changed: true,
    identity: true,
  },
  {
    name: 'rest callback unknown index',
    body: `${FORM}let result:unknown;const index=id.length%1;form.forEach((...args)=>{(args[index] as typeof holder.file).current=id;result=args[index];});`,
    changed: true,
    identity: true,
  },
  {
    name: 'rest callback pattern',
    body: `${FORM}let result:unknown;form.forEach((...[value])=>{(value as typeof holder.file).current=id;result=value;});`,
    changed: true,
    identity: true,
  },
  {
    name: 'imported blob stays conservative',
    holder: BLOB,
    body: `${FORM}const result=form.get('file') as unknown as typeof holder.file;result.current=id;`,
    changed: false,
    identity: false,
    expectedPrivate: true,
  },
  {
    name: 'conditional form read under a whole follow',
    body: "const a=new FormData();const b=new FormData();const inner=Object.assign(new File(['i'],'i.txt',{lastModified:0}),{inner:holder.file});b.append('file',inner);const outer=Object.assign(new File(['y'],'outer.txt',{lastModified:0}),{box:(id.length===0?a:b).get('file') as typeof inner});a.append('file',outer);a.append('next',(a.get('file') as typeof outer).box);const result=(a.get('next') as typeof inner).inner;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'mutual growth between two forms',
    body: "const a=new FormData();const b=new FormData();const outer=Object.assign(new File(['y'],'outer.txt',{lastModified:0}),{box:holder.file});a.append('file',outer);b.append('file',(a.get('file') as typeof outer).box);a.append('next',id.length===0?(b.get('file') as typeof outer).box:outer);const result=(a.get('next') as typeof outer).box;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'rest callback shift',
    body: `${FORM}let result:unknown;form.forEach((...args)=>{const value=args.shift() as typeof holder.file;value.current=id;result=value;});`,
    changed: true,
    identity: true,
  },
  {
    name: 'rest callback list',
    body: `${FORM}let result:unknown;form.forEach((...args)=>{(args as unknown as typeof holder.file).current=id;result=args;});`,
    changed: false,
    identity: false,
    expectedPrivate: true,
  },
];

describe('native FormData reads retain inserted File origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-holder.ts', row.holder ?? FILE],
      [
        'viewer-store.ts',
        [
          "import { holder } from '@/viewer-holder';",
          `export async function rememberViewer(id: string) { ${row.body} return (result as unknown) === holder.file; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export async function GET() { await rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'components/capture.reactive.tsx':
        "import {holder} from '@/viewer-holder';export default function Capture(){return <span>{holder.file.current}</span>}",
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        "import Capture from '@/components/capture.reactive';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.file.current}><Capture />{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
      'components/capture.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2025.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files
      .flatMap((file) => {
        const syntactic = program.getSyntacticDiagnostics(file);
        return [...syntactic, ...program.getSemanticDiagnostics(file)];
      })
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const sources = ${JSON.stringify(modules)};`,
        'const urls = new Map();',
        'for (const [name, original] of sources) {',
        '  let source = original;',
        '  for (const [specifier, url] of urls) {',
        '    source = source.replaceAll(JSON.stringify(specifier), JSON.stringify(url));',
        '    source = source.replaceAll(String.fromCharCode(39) + specifier + String.fromCharCode(39), JSON.stringify(url));',
        '  }',
        "  const text = stripTypeScriptTypes(source, { mode: 'strip' });",
        "  urls.set('@/' + name.slice(0, -3), 'data:text/javascript;base64,' + Buffer.from(text).toString('base64'));",
        '}',
        "const { holder } = await import(urls.get('@/viewer-holder'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        'const before = holder.file.current;',
        "const identity = await rememberViewer('private');",
        'console.log(JSON.stringify({ before, after: holder.file.current, identity }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: '',
      after: row.changed ? 'private' : '',
      identity: row.identity,
    });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    expect(compiled.manifest?.components['components/capture']?.shareable).toBe(!expectedPrivate);
  });
});
