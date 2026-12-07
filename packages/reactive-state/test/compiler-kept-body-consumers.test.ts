import {
  isCallExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('consuming a retained native body', () => {
  const { apps, compile } = compilerApplications();
  const retained = expect.stringContaining('keeps between calls');

  it.each([
    {
      made: "new (class extends Response { constructor(){super('unused');return {text(){return 'ready'}};} })()",
      consumes: false,
    },
    {
      made: "new (class extends (class extends Response {constructor(){super();return new Response('base');}}) { constructor(){super();return {text(){return 'ready'}};} text(){return this.statusText;} })()",
      consumes: false,
    },
    {
      made: "new (class extends Response { constructor(body:string); constructor(body:string){super();return new Response(body);} })('page')",
      consumes: true,
    },
    {
      made: "Reflect.construct.call(Reflect, class extends Response {constructor(){super();return new Response('page');}}, [])",
      consumes: true,
    },
    {
      made: "Reflect.construct.apply(Reflect, [class extends Response {constructor(){super();return new Response('page');}}, []])",
      consumes: true,
    },
    {
      made: "new (class extends (class extends Response {constructor(){super();return new Response('page');}}) {text=()=>Promise.resolve('cached');})()",
      consumes: false,
    },
    {
      made: "new (class extends (class extends Response {constructor(){super();return new Response('page');}}) {text(){return Promise.resolve('cached');}})()",
      consumes: true,
    },
    {
      made: "new (class extends (class extends Response {constructor(){super();return new Response('page');}}) {declare text: () => Promise<string>;})()",
      consumes: true,
    },
    {
      made: "new (class extends (class extends Response {constructor(){super();return new Response('page');}}) {text=()=>Promise.resolve('cached'); constructor(){super();this.text=Response.prototype.text;}})()",
      consumes: true,
    },
    { made: 'new Response(null, { status: 204 })', consumes: false },
    { made: 'new Request("https://example.test/")', consumes: false },
    { made: 'new Response("text")', consumes: true },
    { made: 'new (class extends Response {})(null, { status: 204 })', consumes: false },
    { made: 'new (class extends Response {})()', consumes: false },
    { made: 'new (class extends (class extends Response {}) {})(null)', consumes: false },
    { made: 'new (class extends Request {})("https://example.test/")', consumes: false },
    { made: 'new (class extends Response {})("text")', consumes: true },
    { made: 'new (class extends Response {})(String(1))', consumes: true },
    {
      made: 'new (class extends Request {})("https://example.test/", { method: "POST", body: "x" })',
      consumes: true,
    },
  ])('checks a shared helper reading $made', async ({ made, consumes }) => {
    const app = await application({
      'domain/observe.ts': `const kept = ${made}; export function label(text: string) { void kept.text(); return text; }`,
      'components/observe.reactive.tsx': [
        "import { useReactiveState } from 'framework/react';",
        "import TodoCommands from '@/components/todo-commands.reactive';",
        "import { label } from '@/domain/observe';",
        'export default function Observe({ projectId, first }: { projectId: string; first: string }) {',
        'const [selected, setSelected] = useReactiveState(first);',
        'return <section><button onClick={() => setSelected(first)}>reset</button><TodoCommands projectId={projectId} id={label(selected)} /></section>; }',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason)).toStrictEqual(
      consumes ? [retained] : [],
    );
  });

  it.each([
    {
      made: "Reflect.construct.call(Reflect, class extends Response {constructor(){super();return new Response('page');}}, [])",
      consumes: true,
    },
    {
      made: "Reflect.construct.apply(Reflect, [class extends Response {constructor(){super();return new Response('page');}}, []])",
      consumes: true,
    },
    {
      made: "new (class extends Response {declare text:()=>Promise<string>})('page')",
      consumes: true,
    },
    { made: "new (class extends Response {text:()=>Promise<string>})('page')", consumes: false },
    {
      made: "new (class extends Response {declare statusText:string; text(){return Promise.resolve(this.statusText)}})('page')",
      consumes: false,
    },
    {
      made: "new (class extends Response {declare clone:()=>Response})('page').clone()",
      consumes: true,
    },
    {
      made: "new (class extends (class extends Response {text(){return 'cached';}}) { text=Response.prototype.text; })('page')",
      consumes: true,
    },
    {
      made: "new (class extends (class extends Response {text=Response.prototype.text;}) { text(){return 'cached';} })('page')",
      consumes: true,
    },
    {
      made: "new (class extends (class extends Response {text=()=>Promise.resolve('cached');}) { text=Response.prototype.text; })('page')",
      consumes: true,
    },
    {
      made: "new (class extends (class extends Response {text=Response.prototype.text;}) { text=()=>Promise.resolve('cached'); })('page')",
      consumes: false,
    },
    {
      made: "new (class extends (class extends Response {text(){return 'cached';}}) { constructor(s){super(s);} text(){return super.arrayBuffer();} })('page')",
      consumes: true,
    },
    {
      made: "new (class extends Response { make(){return new Response('sample')} clone(){return this.make()} })().clone()",
      consumes: true,
    },
    {
      made: 'new (class extends Response { make(){return new Response(null)} clone(){return this.make()} })().clone()',
      consumes: false,
    },
    {
      made: "new (class extends Response { second(){return new Response('second')} first(){return this.second()} clone(){return this.first()} })().clone()",
      consumes: true,
    },
    {
      made: 'new (class extends Response { make(){return this.make()} clone(){return this.make()} })().clone()',
      consumes: false,
    },
    {
      made: "Reflect.construct.call(Reflect, class extends Response {constructor(){super();return new Response(null);} clone(){return new Response('unused');}}, []).clone()",
      consumes: false,
    },
    {
      made: "Reflect.construct.apply(Reflect,[class extends Response {constructor(){super();return new Response('page');} clone(){return new Response(null);}}, []]).clone()",
      consumes: true,
    },
    {
      made: "Reflect.construct(class extends Response {clone(){return new Response('unused');}}, ['page'], class extends Response { clone(){return new Response(null);} }).clone()",
      consumes: false,
    },
    {
      made: "Reflect.construct(class extends Response {clone(){return new Response(null);}}, ['page'], class extends Response { clone(){return new Response('page');} }).clone()",
      consumes: true,
    },
    {
      made: "new (class extends Response { constructor(){super(); return {clone(){return new Response('page');}};} clone(){return new Response(null);} })().clone()",
      consumes: true,
    },
    {
      made: "new (class extends Response { constructor(){super(); return {clone(){return new Response(null);}};} clone(){return new Response('unused');} })().clone()",
      consumes: false,
    },
    {
      made: "new (class extends Response { #cached='fixed'; setCache(v){ this.#cached=v; } text(){return Promise.resolve(this.#cached);} })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { #cached='fixed'; text(){return this.#cached();} })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { #cached='fixed'; text(){return Promise.resolve(this.#cached);} reads(){return this.#cached;} })('payload')",
      consumes: false,
    },
    {
      made: 'new (class extends Response { constructor(){super(); return new Response(null);} text(){return Promise.resolve(this.statusText);} })()',
      consumes: false,
    },
    {
      made: "new (class extends Response { constructor(){super(); return flag ? new Response('populated') : new Response(null);} text(){return Promise.resolve(this.statusText);} })()",
      consumes: true,
    },
    {
      made: "new (class extends Response { clone=Response.prototype.clone; })('payload').clone()",
      consumes: true,
    },
    {
      made: "new (class extends Response { get clone(){return Response.prototype.clone} })('payload').clone()",
      consumes: true,
    },
    {
      made: 'new (class extends Response { clone=Response.prototype.clone; })(null).clone()',
      consumes: false,
    },
    {
      made: "new (class extends Response { clone=()=>({}); })('payload').clone()",
      consumes: false,
    },
    {
      made: "new (class extends Response { text = Response.prototype.text; })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { get text() { return Response.prototype.text; } })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { constructor() { super(); return new Response('payload'); } text() { return Promise.resolve(this.statusText); } })()",
      consumes: true,
    },
    {
      made: "new (class extends Response { constructor() { super('payload'); return this; } text() { return Promise.resolve(this.statusText); } })()",
      consumes: false,
    },
    {
      made: "new (class extends Response { #cached='fixed'; text() { return Promise.resolve(this.#cached); } })('payload')",
      consumes: false,
    },
    {
      made: "new (class extends Response { get #cached() { return super.text(); } text() { return this.#cached; } })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { #reader=Response.prototype.text; text() { return this.#reader(); } })('payload')",
      consumes: true,
    },
    { made: "new (class extends Response { #private = 1; })('payload')", consumes: true },
    {
      made: "new (class extends Response { #text() { return 'quiet'; } })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { clone() { return new Response('copy'); } })('payload').clone()",
      consumes: true,
    },
    {
      made: "new (class extends Response { clone() { return new Response(null); } })('payload').clone()",
      consumes: false,
    },
    {
      made: "new (class extends Response { text() { return Promise.resolve(this.statusText); } })('payload')",
      consumes: false,
    },
    {
      made: "new (class extends Response { text() { return this.arrayBuffer(); } })('payload')",
      consumes: true,
    },
    {
      made: "new Response().clone.bind(new (class extends Response { clone() { return {}; } })('payload'))()",
      consumes: true,
    },
    { made: 'new Response().clone.bind(new Response(null))()', consumes: false },
    {
      made: "new (class extends Response { constructor() { super('ok'); } get bodyUsed() { return false; } })()",
      consumes: true,
    },
    {
      made: "new (class extends Response { constructor() { super('ok'); } text() { return Promise.resolve('fixed'); } })()",
      consumes: false,
    },
    {
      made: "new (class extends Response { text() { return Promise.resolve('fixed'); } })('payload').clone()",
      consumes: true,
    },
    {
      made: "new (class extends Response { text() { return super.text(); } })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { text() { return super.arrayBuffer(); } })('payload')",
      consumes: true,
    },
    {
      made: "new (class extends Response { text() { return Promise.resolve('fixed'); } })('payload')",
      consumes: false,
    },
    {
      made: "new (class extends Response { clone() { return {text() { return 'fixed'; }}; } })('payload').clone()",
      consumes: false,
    },
    { made: 'new Response()', consumes: false },
    { made: 'new Response(undefined)', consumes: false },
    { made: 'new Request("https://example.test/", { body: null })', consumes: false },
    { made: 'new Response("")', consumes: true },
    { made: 'new Response(content)', consumes: true },
    { made: 'new Request(previous)', consumes: true },
    { made: 'Response.json({ ready: true })', consumes: true },
  ])('checks a selected receiver made by $made', async ({ made, consumes }) => {
    const { changesKept } = await import('../src/compiler/native-body-writes.ts');
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'body.ts',
      `const owner = ${made}; const alias = owner; alias.text();`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    assert(isPropertyAccessExpression(call.expression));

    expect(changesKept('text', call, call.expression.expression)).toBe(consumes);
  });
});

describe('fields on a replacement response', () => {
  it.each([
    ["metadata={source:'fixed'};", false],
    ["metadata=[{source:'fixed'}];", false],
    ['metadata=unknown(this);', true],
  ] as const)('reads through a constructed descendant with %s', async (field, consumes) => {
    const { changesKept } = await import('../src/compiler/native-body-writes.ts');
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Cached extends Response {text(){return Promise.resolve('cached');}} class Replacing extends Cached {constructor(){super();return new Cached('page');}} class Decorated extends Replacing {${field}} const obj=new Decorated(); obj.text();`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    assert(isPropertyAccessExpression(call.expression));

    expect(changesKept('text', call, call.expression.expression)).toBe(consumes);
  });
});

describe('owners of a constructed Request body', () => {
  it.each([
    [
      'reassigned stream',
      'let body = fresh.body; if (flag) body = null;',
      'body',
      ['fresh', 'input'],
    ],
    [
      'destructured const stream',
      "const {body} = new Response('fixed');",
      'body',
      ["new Response('fixed')"],
    ],
    [
      'destructured renamed stream',
      "const {body: kept} = new Response('fixed');",
      'kept',
      ["new Response('fixed')"],
    ],
    [
      'destructured reassigned stream',
      'let {body} = fresh; body = null;',
      'body',
      ['fresh', 'input'],
    ],
    ['conditional stream', '', "flag ? other.body : 'fallback'", ['other']],
    ['logical stream', '', "other.body || 'fallback'", ['other']],
    ['fixed stream', 'const body = fresh.body;', 'body', ['fresh']],
  ] as const)('tracks a %s', async (_name, before, body, expected) => {
    const { handedBodies } = await import('../src/compiler/body-streams.ts');
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'sources.ts',
      [
        "const input = new Request('https://example.test', {method:'POST', body:'input'});",
        "const fresh = new Response('fresh'); const other = new Response('other');",
        before,
        `new Request(input, {body: ${body}, duplex:'half'});`,
      ].join('\n'),
    );
    const call = parsed.sourceFile.statements.at(-1);
    assert(call !== undefined && isExpressionStatement(call));

    expect(new Set(handedBodies(call.expression).map((owner) => owner.getText()))).toStrictEqual(
      new Set(expected),
    );
  });
});

describe('readers and writers on source-defined native instances', () => {
  it.each([
    {
      source:
        'const owner = new Response("sample"); const copy = owner.clone.bind(owner); copy().body.getReader();',
      native: true,
    },
    {
      source:
        'const owner = new Response("sample"); const copy = owner.clone.bind(owner); copy.call(null).body.getReader();',
      native: true,
    },
    {
      source:
        'const owner = new Response("sample"); const copy = Response.prototype.clone.bind(owner); copy().body.getReader();',
      native: true,
    },
    {
      source:
        'const owner = new Response("sample"); const custom = { clone() { return {}; } }; const copy = custom.clone.bind(owner); copy().body.getReader();',
      native: false,
    },
    {
      source:
        'class Local extends Response { constructor() { super("ok"); } get body() { return new ReadableStream(); } } new Local().body.getReader();',
      native: false,
    },
    {
      source:
        'class Base extends Request { get bodyUsed() { return false; } } class Local extends Base { constructor() { super("https://example.test"); } } new Local().body.getReader();',
      native: false,
    },
    {
      source:
        'class Local extends Response { constructor() { super("ok"); } } new Local().body.getReader();',
      native: true,
    },
    {
      source:
        'class Local extends Response { constructor() { super("ok"); } static body = 1; } new Local().body.getReader();',
      native: true,
    },
  ])('tracks the body reader from $source', async ({ source, native }) => {
    const { nativeReaderFactory } = await import('../src/compiler/native-reader-sources.ts');
    using api = openTypeScript();
    using parsed = parseModule(api, 'reader.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeReaderFactory(last.expression.expression, 'read')).toBe(native);
  });

  it.each([
    {
      source:
        "class Local extends WritableStream { constructor() { super(); this.label='audit'; } } new Local().getWriter();",
      native: true,
    },
    {
      source:
        "class Local extends WritableStream { constructor() { super(); const label = 'audit'; this.label = label; } } new Local().getWriter();",
      native: true,
    },
    {
      source:
        'class Local extends WritableStream { constructor(name: string) { super(); const label = name; this.label = label; } } new Local().getWriter();',
      native: true,
    },
    {
      source:
        "class Local extends TransformStream { constructor() { super(); const label = 'audit'; this.label = label; } } new Local().writable.getWriter();",
      native: true,
    },
    {
      source:
        'class Local extends WritableStream { constructor() { super(); const factory = custom; this.getWriter = factory; } } new Local().getWriter();',
      native: false,
    },
    {
      source:
        'class Local extends WritableStream { constructor() { super(); const registered = register(this); this.label = registered; } } new Local().getWriter();',
      native: false,
    },
    {
      source:
        'class Local extends WritableStream { constructor() { super(); this.getWriter=custom; } } new Local().getWriter();',
      native: false,
    },
    {
      source:
        "class Local extends TransformStream { constructor() { super(); this.label='audit'; } } new Local().writable.getWriter();",
      native: true,
    },
    {
      source:
        'class Local extends WritableStream { constructor() { super(); return {getWriter:custom}; } } new Local().getWriter();',
      native: false,
    },
    {
      source:
        'class Local extends WritableStream { getWriter() { return {}; } } new Local().getWriter();',
      native: false,
    },
    {
      source:
        'class Local extends TransformStream { get writable() { return custom; } } new Local().writable.getWriter();',
      native: false,
    },
    {
      source:
        'class Local extends WritableStream { constructor() { super(); } } new Local().getWriter();',
      native: true,
    },
    {
      source:
        'class Base extends WritableStream { constructor() { super(); } } class Local extends Base {} new Local().getWriter();',
      native: true,
    },
    {
      source:
        'class Local extends TransformStream { constructor() { super(); } } new Local().writable.getWriter();',
      native: true,
    },
    {
      source:
        'class Local extends WritableStream { constructor() { super(); } getWriter() { return {}; } } new Local().getWriter();',
      native: false,
    },
    {
      source:
        'class Local extends WritableStream { constructor() { super(); return { getWriter() {} }; } } new Local().getWriter();',
      native: false,
    },
    {
      source:
        'class Sink extends WritableStream { constructor() { super({ write() {} }); } } new Sink().getWriter();',
      native: true,
    },
    {
      source:
        'class Local extends WritableStream {} const owner = new Local(makeSink()); inspect(owner); owner.getWriter();',
      native: true,
    },
    {
      source:
        'class Local extends TransformStream {} const owner = new Local(); inspect(owner); owner.writable.getWriter();',
      native: true,
    },
    {
      source:
        'class Local extends WritableStream {} const owner = new Local(); owner.getWriter = custom; inspect(owner); owner.getWriter();',
      native: false,
    },
    {
      source:
        "class Local extends WritableStream { #label='audit'; getLabel(){ return this.#label; } } new Local().getWriter()",
      native: true,
    },
    {
      source:
        "class Local extends WritableStream { #getWriter(){return 'independent'} } new Local().getWriter()",
      native: true,
    },
    {
      source:
        "class Local extends TransformStream { #writable='private'; } new Local().writable.getWriter()",
      native: true,
    },
    {
      source:
        "class Local extends WritableStream { #label='audit'; getWriter(){return custom} } new Local().getWriter()",
      native: false,
    },
    {
      source:
        'const get=WritableStream.prototype.getWriter;class Local extends WritableStream { getWriter=get; } new Local().getWriter()',
      native: true,
    },
    {
      source:
        'const get=WritableStream.prototype.getWriter;class Local extends WritableStream { get getWriter(){return get;} } new Local().getWriter()',
      native: true,
    },
    {
      source:
        'class Local extends WritableStream { get getWriter(){return function(){return {}};} } new Local().getWriter()',
      native: false,
    },
    {
      source:
        'class Sink extends WritableStream {declare getWriter: () => WritableStreamDefaultWriter} new Sink().getWriter()',
      native: true,
    },
    {
      source:
        'abstract class Base extends WritableStream {abstract getWriter: () => WritableStreamDefaultWriter} class Sink extends Base {} new Sink().getWriter()',
      native: true,
    },
    {
      source:
        'class Sink extends WritableStream {getWriter: () => WritableStreamDefaultWriter} new Sink().getWriter()',
      native: false,
    },
    {
      source:
        'class Sink extends TransformStream {declare writable: WritableStream} new Sink().writable.getWriter()',
      native: true,
    },
    { source: 'class Local extends WritableStream {} new Local().getWriter();', native: true },
    {
      source: 'class Local extends WritableStream {} const owner = new Local(); owner.getWriter();',
      native: true,
    },
    {
      source:
        'class Local extends WritableStream {} const owner = new Local(); owner.getWriter = custom; owner.getWriter();',
      native: false,
    },
    {
      source: 'class Local extends TransformStream {} new Local().writable.getWriter();',
      native: true,
    },
    { source: 'new WritableStream().getWriter();', native: true },
  ])('tracks the writable member from $source', async ({ source, native }) => {
    const { nativeWriterFactory } = await import('../src/compiler/native-writer-sources.ts');
    using api = openTypeScript();
    using parsed = parseModule(api, 'writer.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeWriterFactory(last.expression.expression, 'write')).toBe(native);
  });
});

describe('bodies selected from synchronous local return values', () => {
  it.each([
    ["function make(){return new Response('fixture')} make()", true],
    ["function take(value){return value} take(new Response('fixture'))", true],
    ['function make(){return new Response(null)} make()', false],
    ["function make(){return {text(){return 'fixture'}}} make()", false],
    ['function make(){return make()} make()', false],
    ["async function make(){return new Response('fixture')} make()", false],
  ] as const)('reads the ordinary return of %s', async (source, expected) => {
    const { nativeBodyOwner } = await import('../src/compiler/native-reader-sources.ts');
    using api = openTypeScript();
    using parsed = parseModule(api, 'returns.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement && isExpressionStatement(statement));

    expect(nativeBodyOwner(statement.expression, 'text')).toBe(expected);
  });
});

describe('body owners handed to another native request', () => {
  it.each([
    { call: 'fetch.call(null, ...prefix, { body: other.body });', held: ['other'] },
    { call: 'fetch.apply(null, [...prefix, { body: other.body }]);', held: ['other'] },
    {
      call: 'const tuple = ["https://example.test/", { body: other.body }]; observe(tuple); Reflect.apply(fetch, null, tuple);',
      held: ['other'],
    },
    {
      call: 'const options = {body: other.body}; const send = fetch.bind(null, ...prefix); send("https://example.test/", options);',
      held: ['other'],
    },
    { call: 'fetch.call(null, ...prefix, { headers: other });', held: [] },
    { call: 'new Request(input, { method: "POST", body: other.body });', held: ['other'] },
    {
      call: 'const stream = new ReadableStream(); new Request(input, { method: "POST", body: stream });',
      held: [],
    },
    {
      call: 'const stream = new ReadableStream(); new Request(input, { body: flag ? "text" : stream });',
      held: [],
    },
    { call: 'new Request(input, { body: new Response(null).body });', held: ['input'] },
    { call: 'new Request(input, { body: nullable });', held: ['input'] },
    { call: 'new Request(input, { body: nullable && "text" });', held: ['input'] },
    { call: 'new Request(input, { body: nullable ?? "text" });', held: [] },
    { call: 'new Request(input, { body: null });', held: ['input'] },
    { call: 'new Request(input, { body: "" });', held: [] },
  ])('retains the possible source bodies in $call', async ({ call, held }) => {
    const { keptHandedBodies } = await import('../src/compiler/native-body-writes.ts');
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'handoff.ts',
      [
        'const input = new Request("https://example.test/", { method: "POST", body: "input" });',
        'const other = new Response("other");',
        call,
      ].join('\n'),
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    const owners = keptHandedBodies(last.expression).map((node) => node.getText());

    expect(new Set(owners)).toStrictEqual(new Set(held));
  });
});
