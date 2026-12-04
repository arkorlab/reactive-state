import {
  type Node,
  isBinaryExpression,
  isCallExpression,
  isExpressionStatement,
  isForOfStatement,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { installedArrayWrite } from '../src/compiler/array-installed-accessors.ts';
import { keptMethodWrite, keptWrite } from '../src/compiler/settled.ts';
import { isWrittenAt } from '../src/compiler/shared-import-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('shared targets of native writes', () => {
  it.each([
    ['whole clone options', 'structuredClone({}, shared);', true],
    ['imported transfer list', 'structuredClone({}, {transfer:shared});', true],
    ['imported transfer element', 'structuredClone({}, {transfer:[shared]});', true],
    ['clone input without transfer', 'structuredClone(shared, {});', false],
    ['other options field', 'structuredClone(0,{other:shared,transfer:[]});', false],
    ['non-native clone', 'function structuredClone(){} structuredClone({},shared);', false],
    ['unchanged let alias', 'let assign=Object.assign; assign(shared,{});', true],
    ['unchanged var alias', 'var copy=Object.assign; const assign=copy; assign(shared,{});', true],
    ['destructured native alias', 'let {assign}=Object; assign(shared,{});', true],
    ['changed native alias', 'let assign=Object.assign;assign=local;assign(shared,{});', false],
    ['read-only native source', 'let assign=Object.assign; assign({},shared);', false],
    [
      'forwarded native target',
      'const apply=Reflect.apply; apply(Object.assign,null,[shared,{}]);',
      true,
    ],
    [
      'forwarded native source',
      'const apply=Reflect.apply; apply(Object.assign,null,[{},shared]);',
      false,
    ],
    [
      'changed forwarding function',
      'let apply=Reflect.apply;apply=local;apply(Object.assign,null,[shared,{}]);',
      false,
    ],
    [
      'changed forwarded function',
      'let assign=Object.assign;assign=local;const apply=Reflect.apply;apply(assign,null,[shared,{}]);',
      false,
    ],
    ['unchanged clone alias', 'let clone=structuredClone;clone(0,shared);', true],
    ['changed clone alias', 'let clone=structuredClone;clone=value=>value;clone(0,shared);', false],
    [
      'changed borrowed clone alias',
      'let clone=structuredClone;clone=value=>value;clone.call(null,0,shared);',
      false,
    ],
    [
      'unrelated local method',
      'const Object={assign(){}}; let assign=Object.assign;assign(shared,{});',
      false,
    ],
    [
      'loop member and local stream',
      'async function read(){const stream=new ReadableStream();for await(shared.last of stream){}}',
      true,
    ],
    [
      'destructured loop member and local stream',
      'async function read(){const stream=new ReadableStream();for await([shared.last] of stream){}}',
      true,
    ],
  ] as const)('%s', (_name, code, written) => {
    using api = openTypeScript();
    using module = parseModule(api, 'target.ts', `import { shared } from './state'; ${code}`);
    const pending: Node[] = [...module.sourceFile.statements];
    let found = false;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isIdentifier(node) && node.text === 'shared') found ||= isWrittenAt(node);
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(found).toBe(written);
  });

  it.each([
    ['retained array body, local target', 'let chunk;for await(chunk of this.body){}', false],
    ['retained array body, declared target', "for await(const chunk of this['body']){}", false],
    ['saved retained array body', 'const rows=this.body;for await(const chunk of rows){}', false],
    [
      'destructured retained array body',
      'const {body:rows}=this;for await(const chunk of rows){}',
      false,
    ],
    ['retained array body, retained target', 'for await(this.chunk of this.body){}', true],
    ['retained native stream field', 'for await(const chunk of this.native.body){}', true],
    ['retained message text', 'for await(const part of this.text.body){}', false],
    ['possible native body', 'for await(const part of this.mixed.body){}', true],
    [
      'body overwritten with a native stream',
      'for await(const part of this.body){}',
      true,
      'reader.body=new ReadableStream();',
    ],
    ['fresh chunk, retained stream', 'let chunk;for await(chunk of this.response.body){}', true],
    [
      'fresh chunk, retained stream alias',
      'let chunk;const origin=this.response;for await(chunk of origin.body){}',
      true,
    ],
    ['declared chunk, retained stream', 'for await(const chunk of this.response.body){}', true],
    ['retained chunk, fresh stream', 'for await(this.chunk of new ReadableStream()){}', true],
    ['local stream and chunk', 'let chunk;for await(chunk of new ReadableStream()){}', false],
    ['ordinary iteration', 'let chunk;for(chunk of this.rows){}', false],
  ] as const)('tracks %s in a retained method', (...args) => {
    const [, body, expected, setup = ''] = args;
    using api = openTypeScript();
    using module = parseModule(
      api,
      'reader.ts',
      `const reader={response:new Response(),body:['intro'],text:{body:'intro'},mixed:{body:flag ? [] : new ReadableStream()},native:{body:new ReadableStream()},async consume(){${body}}};${setup}export function run(){reader.consume()}`,
    );
    const pending: Node[] = [...module.sourceFile.statements];
    let found: string | undefined;
    for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
      if (isCallExpression(each) && each.expression.getText() === 'reader.consume')
        found = keptMethodWrite(each)?.text;
      each.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(found).toBe(expected ? 'reader' : undefined);
  });

  it.each([
    [
      'module binding',
      'let latest;async function run(){const stream=new ReadableStream();for await(latest of stream){}}',
      'latest',
    ],
    [
      'module stream',
      'const stream=new ReadableStream();async function run(){let latest;for await(latest of stream){}}',
      'stream',
    ],
    [
      'loop declaration',
      'const stream=new ReadableStream();async function run(){for await(const latest of stream){}}',
      'stream',
    ],
    [
      'local receiver and binding',
      'async function run(){let latest; const stream=new ReadableStream();for await(latest of stream){}}',
      undefined,
    ],
  ] as const)('retains the %s during async stream iteration', (_name, code, expected) => {
    using api = openTypeScript();
    using module = parseModule(api, 'loop.ts', code);
    const pending: Node[] = [...module.sourceFile.statements];
    let name: string | undefined;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isForOfStatement(node)) name = keptWrite(node)?.text;
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(name).toBe(expected);
  });

  it.each([
    ['captured array', 'values[0].count=5', true],
    ['captured alias', 'alias[0].count=5', true],
    ['mutated child', 'values[0].tags.push(5)', true],
    ['captured first element', 'const first=values[0];first.count++', true],
    ['native mutation of an element', 'Object.assign(values[0], {count:1})', true],
    ['array shell alone', 'values[0]={}', false],
    ['other array', 'other[0].count=5', false],
    ['unreached assignment', 'if(false)values[0].count=5', false],
    ['lexical receiver', 'this[0].count=5', false],
    ['deferred nested body', 'const later=()=>{values[0].count=5}', false],
    ['declared chunk from captured stream', 'for await(const chunk of values[0].body){}', true],
    ['assigned chunk from captured stream', 'let chunk;for await(chunk of values[0].body){}', true],
    [
      'fresh stream, loop replaces element',
      'for await(values[0] of new ReadableStream()){}',
      false,
    ],
    ['deferred instance field', 'class Pending { value=(values[0].count=5) }', false],
    ['constructed instance field', 'class Built { value=(values[0].count=5) }new Built()', true],
    ['static initializer', 'class Built { static value=(values[0].count=5) }', true],
    ['eager computed name', 'class Built { [(values[0].count=5)]=0 }', true],
    ['eager static block', 'class Built { static {values[0].count=5} }', true],
  ] as const)('reads an arrow setter writing %s', (_name, body, expected) => {
    using api = openTypeScript();
    using module = parseModule(
      api,
      'setters.ts',
      `const values=[{count:0,tags:[]}];const alias=values,other=[{}];
       Object.defineProperty(values,'join',{set:async()=>{${body}}}); values.join=1;`,
    );
    const last = module.sourceFile.statements.at(-1);
    assert(
      last !== undefined && isExpressionStatement(last) && isBinaryExpression(last.expression),
    );
    const target = last.expression.left;
    assert(isPropertyAccessExpression(target));

    expect(installedArrayWrite(target.expression, last.expression)).toBe(expected);
  });
});

function consumer(specifier: string): string {
  return [
    "import {useReactiveState} from 'framework/react';",
    `import {options} from '${specifier}';`,
    "import TodoCommands from '@/components/todo-commands.reactive';",
    'export default function TodoFilter({projectId,first}:{projectId:string;first:string}){',
    'structuredClone({count:1},options);const [value,setValue]=useReactiveState(first);',
    'return<section><button onClick={()=>setValue(first)}>reset</button><TodoCommands projectId={projectId} id={value}/></section>}',
  ].join('\n');
}

describe('shared options of a native clone', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    ['empty list', 'export const options={transfer:[]};', false],
    ['no transfer option', 'export const options={};', false],
    ['nonempty list', 'export const options={transfer:[new ArrayBuffer(8)]};', true],
    [
      'populated after declaration',
      'export const options={transfer:[]}; options.transfer.push(new ArrayBuffer(8));',
      true,
    ],
    [
      'inherited list',
      'const base={transfer:[new ArrayBuffer(8)]};export const options={__proto__:base};',
      true,
    ],
  ] as const)('checks the imported %s', async (_name, declaration, written) => {
    const app = await application({
      'domain/copy-options.ts': declaration,
      'components/todo-filter.reactive.tsx': consumer('@/domain/copy-options'),
    });
    apps.push(app);
    const result = compile(app);
    const diagnostic = expect.stringContaining('a write here stays');

    expect(result.refusals.map((each) => each.reason)).toStrictEqual(written ? [diagnostic] : []);
  });

  it.each([
    [
      'another module populates the same export',
      "import {options as copy} from './copy-options';copy.transfer.push(new ArrayBuffer(4));",
      './copy-options',
      true,
    ],
    [
      'barrel mutates the same export',
      "import {options} from './copy-options';options.transfer.push(new ArrayBuffer(4));export {options};",
      './other-user',
      true,
    ],
    [
      'namespace consumer populates the same export',
      "import * as data from './copy-options';data.options.transfer.push(new ArrayBuffer(4));",
      './copy-options',
      true,
    ],
    [
      'a second clone-only consumer',
      "import {options as copy} from './copy-options';export const copied=()=>structuredClone({},copy);",
      './copy-options',
      false,
    ],
    [
      'a type-only import',
      "import type {options} from './copy-options';export type Copy=typeof options;",
      './copy-options',
      false,
    ],
    [
      'unrelated value from the same module',
      "import {other} from './copy-options';other.push(1);",
      './copy-options',
      false,
    ],
    ['pure re-export', "export {options} from './copy-options';", './other-user', false],
  ] as const)('checks %s across application modules', async (_name, source, specifier, written) => {
    const app = await application({
      'domain/copy-options.ts': 'export const options={transfer:[]};export const other=[];',
      'domain/other-user.ts': source,
      'components/todo-filter.reactive.tsx': consumer(specifier.replace('./', '@/domain/')),
    });
    apps.push(app);
    const result = compile(app);
    const diagnostic = expect.stringContaining('a write here stays');

    expect(result.refusals.map((each) => each.reason)).toStrictEqual(written ? [diagnostic] : []);
  });
});
