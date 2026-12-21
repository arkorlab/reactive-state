import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CONSTRUCTOR_INPUT = 'reads `ReadableStreamDefaultReader`, an input nothing tracks';

/** What the holder keeps, what the store runs on it, and how the board and the child are judged. */
interface Case {
  readonly name: string;
  readonly holder: string;
  readonly called: string;
  readonly changed: boolean;
  /** Whether the board is private, where that is not `changed`. */
  readonly expectedPrivate?: boolean;
  /** Whether the child is unshared, where that is not whether the board is private. */
  readonly expectedChildPrivate?: boolean;
  /** Whether the board's reason says a write, where that is not whether the board is private. */
  readonly expectedBoardWrites?: boolean;
  /** The input the board's and the child's reasons name, where it is not a write between calls. */
  readonly inputReason?: string;
}

const CASES: readonly Case[] = [
  {
    name: 'json-reader-call-reported',
    holder:
      'export function box() {} box.response = Response.json.call(Response, { secret: 1 }); box.reader = box.response.body!.getReader();',
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'json-reader-apply',
    holder:
      'export function box() {} box.response = Response.json.apply(Response, [{ secret: 1 }]); box.reader = box.response.body!.getReader();',
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'json-reader-reflect-apply',
    holder:
      'export function box() {} box.response = Reflect.apply(Response.json, Response, [{ secret: 1 }]); box.reader = box.response.body!.getReader();',
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'json-reader-alias-call',
    holder:
      'const make = Response.json; export function box() {} box.response = make.call(Response, { secret: 1 }); box.reader = box.response.body!.getReader();',
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'bound-getreader-holder-property',
    holder:
      "export function box() {} box.response=new Response('secret'); box.get=ReadableStream.prototype.getReader.bind(box.response.body!) as unknown as () => ReadableStreamDefaultReader<Uint8Array>; box.reader=box.get();",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'bound-getreader-other-body-conservative',
    holder:
      "export function box() {} box.response=new Response('secret'); box.reader=(ReadableStream.prototype.getReader.bind(new Response('other').body!) as unknown as () => ReadableStreamDefaultReader<Uint8Array>)();",
    called: 'await box.reader.read()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'bound-getreader-replaced-factory-conservative',
    holder:
      "Object.defineProperty(ReadableStream.prototype,'getReader',{configurable:true,value(){return {read:async()=>({done:true,value:undefined})}}}); export function box() {} box.response=new Response('secret'); box.reader=(ReadableStream.prototype.getReader.bind(box.response.body!) as unknown as () => ReadableStreamDefaultReader<Uint8Array>)();",
    called: 'await box.reader.read()',
    changed: false,
    expectedPrivate: true,
  },

  {
    // Known precision gap: `ReadableStream.prototype.getReader` is bound to a retained response
    // body (borrowed with another receiver) and the bound function is read but not called; the
    // compile counts the receiver as written and refuses the route and the child.
    name: 'bound-getreader-uninvoked',
    holder:
      "export function box() {} box.response = new Response('secret'); box.reader = (ReadableStream.prototype.getReader.bind(box.response.body!) as unknown as () => ReadableStreamDefaultReader<Uint8Array>)();",
    called: 'const read=box.reader.read.bind(box.reader); void read',
    changed: false,
    expectedPrivate: true,
  },

  {
    name: 'bound-getreader-inline',
    holder:
      "export function box() {} box.response = new Response('secret'); box.reader = (ReadableStream.prototype.getReader.bind(box.response.body!) as unknown as () => ReadableStreamDefaultReader<Uint8Array>)();",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'subclass-consumer-super-override',
    holder:
      "class Reply extends Response { override text(){return super.text()} } export function box() {} box.response = new Reply('secret');",
    called: 'await box.response.text()',
    changed: true,
  },

  {
    name: 'subclass-consumer-request',
    holder:
      "class Send extends Request {} export function box() {} box.response = new Send('https://example.test/',{method:'POST',body:'secret'});",
    called: 'await box.response.text()',
    changed: true,
  },
  {
    name: 'subclass-consumer-explicit',
    holder:
      "class Reply extends Response { constructor(){super('secret');void 0;} } export function box() {} box.response = new Reply();",
    called: 'await box.response.text()',
    changed: true,
  },
  {
    name: 'subclass-consumer-arraybuffer',
    holder:
      "class Reply extends Response {} export function box() {} box.response = new Reply('secret');",
    called: 'await box.response.arrayBuffer()',
    changed: true,
  },
  {
    name: 'subclass-consumer-blob',
    holder:
      "class Reply extends Response {} export function box() {} box.response = new Reply('secret');",
    called: 'await box.response.blob()',
    changed: true,
  },
  {
    name: 'subclass-consumer-bytes',
    holder:
      "class Reply extends Response {} export function box() {} box.response = new Reply('secret');",
    called: 'await box.response.bytes()',
    changed: true,
  },
  {
    name: 'subclass-consumer-json',
    holder:
      "class Reply extends Response {} export function box() {} box.response = new Reply('{}');",
    called: 'await box.response.json()',
    changed: true,
  },
  {
    name: 'subclass-consumer-formdata',
    holder:
      "class Reply extends Response {} export function box() {} box.response = new Reply('x=y',{headers:{'content-type':'application/x-www-form-urlencoded'}});",
    called: 'await box.response.formData()',
    changed: true,
  },
  {
    name: 'subclass-consumer-own-override',
    holder:
      "class Reply extends Response { override text(){return Promise.resolve('fixed')} } export function box() {} box.response = new Reply('secret');",
    called: 'await box.response.text()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'subclass-consumer-proto-override',
    holder:
      "class Reply extends Response {} Object.defineProperty(Reply.prototype,'text',{configurable:true,value(){return Promise.resolve('fixed')}}); export function box() {} box.response = new Reply('secret');",
    called: 'await box.response.text()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'subclass-consumer-clone',
    holder: "export function box() {} box.response = new Response('secret').clone();",
    called: 'await box.response.text()',
    changed: true,
  },
  {
    name: 'subclass-consumer-factory',
    holder: "export function box() {} box.response = Response.json({secret:'x'});",
    called: 'await box.response.text()',
    changed: true,
  },

  {
    name: 'subclass-consumer-reported',
    holder:
      "class Reply extends Response {} export function box() {} box.response = new Reply('secret');",
    called: 'await box.response.text()',
    changed: true,
  },

  {
    name: 'clone-reader-borrow-clone-call',
    holder:
      "export function box() {} box.response=Response.prototype.clone.call(new Response('secret')); box.reader=box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'clone-reader-borrow-clone-apply',
    holder:
      "export function box() {} box.response=Response.prototype.clone.apply(new Response('secret'), []); box.reader=box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'clone-reader-borrow-clone-reflect',
    holder:
      "export function box() {} box.response=Reflect.apply(Response.prototype.clone, new Response('secret'), []); box.reader=box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'clone-reader-fake-method-conservative',
    holder:
      "Object.defineProperty(Response.prototype,'clone',{configurable:true,value(){return {body:new Response('secret').body,bodyUsed:false}}}); export function box() {} box.response = new Response('secret').clone(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'clone-reader-borrowed-factory',
    holder:
      "export function box() {} box.response=new Response('secret').clone(); box.reader=ReadableStream.prototype.getReader.call(box.response.body!) as unknown as ReadableStreamDefaultReader<Uint8Array>;",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'clone-reader-request',
    holder:
      "export function box() {} box.response = new Request('https://example.test/', {method:'POST',body:'secret'}).clone(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'clone-reader-chain',
    holder:
      "export function box() {} box.response = new Response('secret').clone().clone(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'clone-reader-original-quiet',
    expectedPrivate: true,
    holder:
      "export function box() {} box.response = new Response('secret'); box.clone = box.response.clone(); box.reader = box.clone.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },

  {
    name: 'clone-reader-reported',
    holder:
      "export function box() {} box.response = new Response('secret').clone(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'explicit-reader-reflect-write',
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = Reflect.construct(Reply, []) as Reply; box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'explicit-reader-constructor-tail-write',
    holder:
      "class Reply extends Response { constructor() { super('secret'); void 0; } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'explicit-reader-native-void-alias-write',
    holder:
      "const Native = Response; void Native; class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'explicit-reader-native-array-alias-write',
    holder:
      "const Native = Response; const values = [Native]; void values; class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'explicit-reader-forward-body-write',
    holder:
      "class Reply extends Response { constructor() { super('secret'); } override get body() { return super.body; } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'explicit-reader-forward-bodyused-write',
    holder:
      "class Reply extends Response { constructor() { super('secret'); } override get bodyUsed() { return super.bodyUsed; } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },

  {
    name: 'explicit-reader-class-void-alias-write',
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } const Alias=Reply; void Alias; export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
    expectedChildPrivate: true,
  },
  {
    name: 'explicit-reader-holder-void-alias-write',
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader(); const alias=box; void alias;",
    called: 'await box.reader.read()',
    changed: true,
    expectedChildPrivate: true,
  },
  {
    name: 'explicit-reader-after-native-prototype-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader(); Object.defineProperty(Response.prototype,'bodyUsed',{configurable:true,get:()=>false});",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-after-class-prototype-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader(); Object.defineProperty(Reply.prototype,'bodyUsed',{configurable:true,get:()=>false});",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-after-instance-override-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader(); Object.defineProperty(box.response,'bodyUsed',{configurable:true,value:false});",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-body-override-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } override get body() { return new Response('other').body; } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-request-boundary',
    holder:
      "class Send extends Request { constructor() { super('https://example.test/',{method:'POST',body:'secret'}); } } export function box() {} box.response = new Send(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'explicit-reader-native-prototype-quiet',
    expectedPrivate: true,
    holder:
      "Object.defineProperty(Response.prototype,'bodyUsed',{configurable:true,get:()=>false}); class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-outer-argument-effect-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor(_ignored?:unknown) { super('secret'); } } export function box() {} box.response = new Reply((Object.defineProperty(Response.prototype,'bodyUsed',{configurable:true,get:()=>false}),0)); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-default-argument-effect-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor(_ignored=(Object.defineProperty(Response.prototype,'bodyUsed',{configurable:true,get:()=>false}),0)) { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-reflect-newtarget-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } class Fixed extends Reply { override get bodyUsed() { return false; } } export function box() {} box.response = Reflect.construct(Reply, [], Fixed) as Reply; box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-reported',
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'explicit-reader-derived',
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } class Child extends Reply {} export function box() {} box.response = new Child(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'explicit-reader-bodyused-override-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } override get bodyUsed() { return false; } } export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-class-prototype-override-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } Object.defineProperty(Reply.prototype,'bodyUsed',{configurable:true,get:()=>false}); export function box() {} box.response = new Reply(); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'explicit-reader-instance-override-quiet',
    expectedPrivate: true,
    holder:
      "class Reply extends Response { constructor() { super('secret'); } } export function box() {} box.response = new Reply(); Object.defineProperty(box.response,'bodyUsed',{configurable:true,value:false}); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
  },
  {
    name: 'bound-response-shadow-body-used-quiet',
    holder:
      "class Response extends globalThis.Response { override get bodyUsed() { return false; } } const Reply = Response.bind(null); export function box() {} box.response = new Reply('secret'); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: false,
    expectedPrivate: true,
    expectedBoardWrites: false,
  },
  {
    name: 'request-default-subclass-reader-body-used',
    holder:
      "class Send extends Request {} export function box() {} box.response = new Send('https://example.test/', { method: 'POST', body: 'secret' }); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'reported-response-subclass-reader-body-used',
    holder:
      "class Reply extends Response {} export function box() {} box.response = new Reply('secret'); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'borrowed-get-reader-apply-retained-body-used',
    holder:
      "export function box() {} box.response = new Response('secret'); box.reader = (ReadableStream.prototype.getReader as (this: ReadableStream<Uint8Array>) => ReadableStreamDefaultReader<Uint8Array>).apply(box.response.body!, []);",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'borrowed-get-reader-reflect-apply-retained-body-used',
    holder:
      "export function box() {} box.response = new Response('secret'); box.reader = Reflect.apply(ReadableStream.prototype.getReader, box.response.body!, []) as ReadableStreamDefaultReader<Uint8Array>;",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'borrowed-get-reader-release-lock-retained-body-quiet',
    holder:
      "export function box() {} box.response = new Response('secret'); box.reader = (ReadableStream.prototype.getReader as (this: ReadableStream<Uint8Array>) => ReadableStreamDefaultReader<Uint8Array>).call(box.response.body!);",
    called: 'box.reader.releaseLock()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'reported-borrowed-get-reader-retained-body-used',
    holder:
      "export function box() {} box.response = new Response('secret'); box.reader = (ReadableStream.prototype.getReader as (this: ReadableStream<Uint8Array>) => ReadableStreamDefaultReader<Uint8Array>).call(box.response.body!);",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'reported-reflected-response-retained-reader-body-used',
    holder:
      "export function box() {} box.response = Reflect.construct(Response, ['secret']); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'retained-default-reader-read',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'retained-default-reader-cancel',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.cancel()',
    changed: true,
  },
  {
    name: 'retained-reader-local-alias',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = box.response.body!.getReader();",
    called: 'const selected = box.reader; await selected.read()',
    changed: true,
  },
  {
    name: 'retained-reader-destructured-alias',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = box.response.body!.getReader();",
    called: 'const { reader } = box; await reader.read()',
    changed: true,
  },
  {
    name: 'retained-request-default-reader',
    holder:
      "export function box() {} box.response = new Request('https://example.test/', { method: 'POST', body: 'x' }); box.reader = box.response.body!.getReader();",
    called: 'await box.reader.read()',
    changed: true,
  },
  {
    name: 'original-body-reader-private-pin',
    holder: "export function box() {} box.response = new Response('x');",
    called: 'await box.response.body!.getReader().read()',
    changed: true,
  },
  {
    name: 'retained-reader-release-lock',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = box.response.body!.getReader();",
    called: 'box.reader.releaseLock()',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'constructed-response-reader-read',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = new ReadableStreamDefaultReader(box.response.body!);",
    called: 'await box.reader.read()',
    changed: true,
    expectedPrivate: true,
    inputReason: CONSTRUCTOR_INPUT,
  },
  {
    name: 'constructed-request-reader-cancel',
    holder:
      "export function box() {} box.response = new Request('https://example.test/', { method: 'POST', body: 'x' }); box.reader = new ReadableStreamDefaultReader(box.response.body!);",
    called: 'await box.reader.cancel()',
    changed: true,
    expectedPrivate: true,
    inputReason: CONSTRUCTOR_INPUT,
  },
  {
    name: 'constructed-native-reader-alias',
    holder:
      "export function box() {} box.response = new Response('x'); const Reader = ReadableStreamDefaultReader; box.reader = new Reader(box.response.body!);",
    called: 'await box.reader.read()',
    changed: true,
    expectedPrivate: true,
    inputReason: CONSTRUCTOR_INPUT,
  },
  {
    name: 'constructed-reader-unused-binding',
    holder:
      "export function box() {} box.response = new Response('x'); box.reader = new ReadableStreamDefaultReader(box.response.body!);",
    called: 'const read = box.reader.read.bind(box.reader); void read',
    changed: false,
    expectedPrivate: true,
    inputReason: CONSTRUCTOR_INPUT,
  },
];

/** A separately retained native reader consumes the body whose shared flag a child reads. */
describe('retained native body readers keep shared children private', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['RETAINED_NATIVE_READER_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = 'expectedPrivate' in row ? row.expectedPrivate : row.changed;
    const childPrivate = 'expectedChildPrivate' in row ? row.expectedChildPrivate : expectedPrivate;
    const boardWrites = 'expectedBoardWrites' in row ? row.expectedBoardWrites : expectedPrivate;
    const inputReason = 'inputReason' in row ? row.inputReason : undefined;
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', row.holder],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          `export async function consumeBody(): Promise<void> { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/consume-body/route.ts': [
        "import { consumeBody } from '@/viewer-store';",
        'export async function GET() { await consumeBody(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-used={String(box.response.bodyUsed)}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/body-used.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function BodyUsed() {',
        '  return <p>{String(box.response.bodyUsed)}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/consume-body/route.ts',
      'app/boards/layout.tsx',
      'components/body-used.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noPropertyAccessFromIndexSignature: true,
      noUncheckedIndexedAccess: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    // The original isolated modules share their actual singleton, including its separately kept reader.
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
        "const { box } = await import(urls.get('@/viewer-box'));",
        "const { consumeBody } = await import(urls.get('@/viewer-store'));",
        'const before = box.response.bodyUsed;',
        'await consumeBody();',
        'console.log(JSON.stringify({ before, after: box.response.bodyUsed }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: boolean;
      readonly after: boolean;
    };

    expect(witnessed).toStrictEqual({ before: false, after: row.changed });

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    const child = done.manifest?.components['components/body-used'];
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      expectedChanged: row.changed,
      expectedPrivate,
      board,
      child,
      refusals: done.refusals,
    });

    expect({ board: board !== undefined, child: child !== undefined }).toStrictEqual({
      board: true,
      child: true,
    });
    expect({ board: board?.shared, child: child?.shareable === true }).toStrictEqual({
      board: !expectedPrivate,
      child: !childPrivate,
    });
    expect({
      board:
        inputReason === undefined
          ? /writes between calls|a member of which code may change/u.test(board?.private ?? '')
          : (board?.private?.includes(inputReason) ?? false),
      child:
        inputReason === undefined
          ? typeof child?.unshared === 'string' && child.unshared.length > 0
          : (child?.unshared?.includes(inputReason) ?? false),
    }).toStrictEqual({ board: boardWrites, child: childPrivate });
  });
});
