import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { writesBetweenCalls } from './support/write-reasons.ts';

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
    name: 'entries iteration',
    body: `${FORM}let result:unknown;for(const [,value] of form.entries()){(value as typeof holder.file).current=id;result=value;}`,
    changed: true,
    identity: true,
  },
  {
    name: 'values iteration',
    body: `${FORM}let result:unknown;for(const value of form.values()){(value as typeof holder.file).current=id;result=value;}`,
    changed: true,
    identity: true,
  },
  {
    name: 'form iteration',
    body: `${FORM}let result:unknown;for(const [,value] of form){(value as typeof holder.file).current=id;result=value;}`,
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
    name: 'reported named forEach callback',
    body: `${FORM}let result:unknown;function visit(value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;}form.forEach(visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'named forEach callback declared after',
    body: `${FORM}let result:unknown;form.forEach(visit);function visit(value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;}`,
    changed: true,
    identity: true,
  },
  {
    name: 'const arrow forEach callback',
    body: `${FORM}let result:unknown;const visit=(value:FormDataEntryValue)=>{(value as typeof holder.file).current=id;result=value;};form.forEach(visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'const function forEach callback',
    body: `${FORM}let result:unknown;const visit=function(value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;};form.forEach(visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'aliased named forEach callback',
    body: `${FORM}let result:unknown;function visit(value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;}const saved=visit;form.forEach(saved);`,
    changed: true,
    identity: true,
  },
  {
    name: 'method forEach callback',
    body: `${FORM}let result:unknown;const visitor={visit(value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;}};form.forEach(visitor.visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'conditional named forEach callback',
    body: `${FORM}let result:unknown;const skip=(_value:FormDataEntryValue)=>{};function visit(value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;}form.forEach(id.length>99?skip:visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'this-typed named forEach callback',
    body: `${FORM}let result:unknown;function visit(this:unknown,value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;}form.forEach(visit,undefined);`,
    changed: true,
    identity: true,
  },
  {
    name: 'named forEach callback of two forms',
    body: `const other=new FormData();other.append('file',Object.assign(new File(['y'],'fresh.txt',{lastModified:0}),{current:''}));${FORM}let result:unknown;function visit(value:FormDataEntryValue){(value as typeof holder.file).current=id;result=value;}other.forEach(visit);form.forEach(visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'named forEach callback rest parameter',
    body: `${FORM}let result:unknown;function visit(...entry:[FormDataEntryValue,string,FormData]){const value=entry[0] as typeof holder.file;value.current=id;result=value;}form.forEach(visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'forEach callback rest parameter',
    body: `${FORM}let result:unknown;form.forEach((...entry)=>{const value=entry[0] as typeof holder.file;value.current=id;result=value;});`,
    changed: true,
    identity: true,
  },
  {
    name: 'named forEach callback form parameter',
    body: `${FORM}let result:unknown;function visit(_value:FormDataEntryValue,_name:string,parent:FormData){const file=parent.get('file') as typeof holder.file;file.current=id;result=file;}form.forEach(visit);`,
    changed: true,
    identity: true,
  },
  {
    name: 'forEach callback form parameter',
    body: `${FORM}let result:unknown;form.forEach((_value,_name,parent)=>{const file=parent.get('file') as typeof holder.file;file.current=id;result=file;});`,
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
    name: 'reported get write-back',
    body: `${FORM}form.append('file',(form.get('file') as any).box);const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'set write-back',
    body: `${FORM}form.set('copy',(form.get('file') as any).box);const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'getAll write-back',
    body: `${FORM}form.append('file',(form.getAll('file')[0] as any).box);const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'values next write-back',
    body: `${FORM}form.append('file',(form.values().next().value as any).box);const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'entries next write-back',
    body: `${FORM}form.append('file',(form.entries().next().value![1] as any).box);const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'forEach callback write-back',
    body: `${FORM}let written=false;form.forEach((value)=>{if(!written){written=true;form.append('copy',(value as any).box);}});const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'form iteration write-back',
    body: `${FORM}for(const [,value] of form){form.append('copy',(value as any).box);break;}const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'looped write-backs',
    body: "const deep=Object.assign(new File(['a'],'a.txt',{lastModified:0}),{box:Object.assign(new File(['b'],'b.txt',{lastModified:0}),{box:Object.assign(new File(['c'],'c.txt',{lastModified:0}),{box:holder.file})})});const form=new FormData();form.append('file',deep);for(let step=0;step<3;step+=1)form.set('file',(form.get('file') as any).box);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'unknown index write-backs',
    body: "const deep=Object.assign(new File(['a'],'a.txt',{lastModified:0}),{box:Object.assign(new File(['b'],'b.txt',{lastModified:0}),{box:Object.assign(new File(['c'],'c.txt',{lastModified:0}),{box:holder.file})})});const form=new FormData();form.append('file',deep);for(let step=0;step<3;step+=1)form.append('file',(form.getAll('file')[step] as any).box);const result=form.getAll('file')[3] as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
  },
  {
    name: 'crossed entry write-backs',
    body: `${FORM}form.append('copy',(form.getAll('file')[0] as any).box);form.append('more',(form.getAll('copy')[0] as any).item);const result=form.get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'crossed form write-backs',
    body: `${FORM}const other=new FormData();other.append('file',(form.get('file') as any).box);form.append('copy',(other.get('file') as any).box);const result=form.get('file') as typeof holder.file;result.current=id;`,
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
    name: 'comma form receiver',
    body: `${FORM}function quiet(){}const result=(quiet(),form).get('file') as typeof holder.file;result.current=id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'comma saved form',
    body: "function quiet(){}const form=(quiet(),new FormData());form.append('file',holder.file);const result=form.get('file') as typeof holder.file;result.current=id;",
    changed: true,
    identity: true,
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
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.file.current}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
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
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes:
        writesBetweenCalls(board?.private) ||
        (board?.private?.includes('a member of which code may change') ?? false),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
