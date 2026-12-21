import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly code: string;
  readonly random: boolean;
  readonly priorPrivate?: boolean;
  readonly uncertainFormData?: boolean;
  /** The engine may throw for this body instead of serialising it (Node 26 does for a FormData whose prototype was replaced). */
  readonly engineMayThrow?: boolean;
}

/** A deterministic throw draws no multipart boundary, so the witness records it as a stable value. */
const RUN_ALLOWING_THROW =
  'const run = () => { try { return shown(); } catch (error) { return "threw " + error?.name; } };';

function witnessRun(row: Case): string {
  return row.engineMayThrow === true ? RUN_ALLOWING_THROW : 'const run = shown;';
}

/** Original reflected body construction may draw multipart randomness inside a private root's child. */
const CASES: readonly Case[] = [
  {
    name: 'response-explicit-super-ignore-init-formdata-quiet',
    code: "class Reply extends Response { constructor() { super('fixed', new FormData() as unknown as ResponseInit); } } return new Reply().headers.get('content-type');",
    random: false,
  },

  {
    name: 'request-explicit-super-unused-quiet',
    code: "class Send extends Request { constructor() { super('https://example.com/', {method:'POST',body:new FormData()}); } } void Send; return 'fixed';",
    random: false,
  },
  {
    name: 'request-explicit-super-shadow-quiet',
    code: "class Request { readonly headers = {get(_name: string) { return 'fixed'; }}; constructor(_url:string,_init:unknown) {} } class Send extends Request { constructor() { super('https://example.com/', {method:'POST',body:new FormData()}); } } return new Send().headers.get('content-type');",
    random: false,
  },
  {
    name: 'request-explicit-super-replaced-formdata-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } FormData = Fixed as unknown as typeof FormData; class Send extends Request { constructor() { super('https://example.com/', {method:'POST',body:new FormData()}); } } return new Send().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },

  {
    name: 'request-explicit-super-text-quiet',
    code: "class Send extends Request { constructor() { super('https://example.com/', {method:'POST',body:'fixed'}); } } return new Send().headers.get('content-type');",
    random: false,
  },

  // A constructor declared by its overloads first: the declaration with a body is the one that runs.

  {
    name: 'audit-super-native-alias-mutated-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } const Data = FormData; void Data; FormData = Fixed as unknown as typeof FormData; class Reply extends Response { constructor() { super(new FormData()); } } return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },

  {
    name: 'audit-bare-formdata-replaced-after-subclass-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } class Reply extends Response { constructor() { super(new FormData()); } } FormData = Fixed as unknown as typeof FormData; return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'audit-bare-formdata-replaced-before-subclass-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } FormData = Fixed as unknown as typeof FormData; class Reply extends Response { constructor() { super(new FormData()); } } return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },

  {
    name: 'assign-request-replaced-keys-alias-quiet',
    code: "Object.keys = (() => { Object.assign = (() => ({method:'POST', body:'fixed'})) as unknown as typeof Object.assign; return []; }) as typeof Object.keys; const keys=Object.keys; keys({}); return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()})).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'assign-request-typed-body-fixed-quiet',
    code: "function make(data: FormData) { return new Request('https://example.com/', Object.assign({method:'POST'}, {body:data})).headers.get('content-type'); } return make('fixed' as unknown as FormData);",
    random: false,
  },
  {
    name: 'assign-request-options-mutated-quiet',
    code: "const opts = Object.assign({method:'POST'}, {body:new FormData()}); opts.body = 'fixed' as unknown as FormData; return new Request('https://example.com/', opts).headers.get('content-type');",
    random: false,
  },
  {
    name: 'assign-request-data-reflect-prototype-quiet',
    code: "const data = new FormData(); Reflect.setPrototypeOf(data, {}); return new Request('https://example.com/', Object.assign({method:'POST'}, {body:data})).headers.get('content-type');",
    random: false,
    engineMayThrow: true,
  },
  {
    name: 'assign-request-data-prototype-replaced-quiet',
    code: "const data = new FormData(); Object.setPrototypeOf(data, {}); return new Request('https://example.com/', Object.assign({method:'POST'}, {body:data})).headers.get('content-type');",
    random: false,
    engineMayThrow: true,
  },
  {
    name: 'assign-request-global-formdata-replaced-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } globalThis.FormData = Fixed as unknown as typeof FormData; return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()})).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'assign-request-formdata-replaced-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } FormData = Fixed as unknown as typeof FormData; return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()})).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'assign-request-global-api-override-quiet',
    code: "globalThis.Object.assign = (() => ({method:'POST', body:'fixed'})) as unknown as typeof Object.assign; return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()})).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'assign-request-prototype-setter-quiet',
    code: "Object.defineProperty(Object.prototype, 'body', {configurable:true, set(_value: FormData) {}}); return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()})).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'assign-request-replaced-keys-quiet',
    code: "Object.keys = (() => { Object.assign = (() => ({method:'POST', body:'fixed'})) as unknown as typeof Object.assign; return []; }) as typeof Object.keys; Object.keys({}); return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()})).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'assign-request-later-text-quiet',
    code: "return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()}, {body:'fixed'})).headers.get('content-type');",
    random: false,
  },
  {
    name: 'assign-request-target-setter-quiet',
    code: "return new Request('https://example.com/', Object.assign({method:'POST', set body(_value: FormData) {}}, {body:new FormData()})).headers.get('content-type');",
    random: false,
  },
  {
    name: 'assign-request-overridden-api-quiet',
    code: "Object.assign = (() => ({method:'POST', body:'fixed'})) as unknown as typeof Object.assign; return new Request('https://example.com/', Object.assign({method:'POST'}, {body:new FormData()})).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-param-default-effect-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } class Reply extends Response { constructor(_x = (FormData = Fixed as unknown as typeof FormData, 0)) { super(new FormData()); } } return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-new-spread-iterator-effect-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } class Reply extends Response { constructor() { super(new FormData()); } } const original = Array.prototype[Symbol.iterator]; Object.defineProperty(Array.prototype, Symbol.iterator, {configurable:true, value() { globalThis.FormData = Fixed as unknown as typeof FormData; return original.call(this); }}); return new Reply(...([] as [])).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-child-spread-iterator-effect-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } class Base extends Response { constructor() { super(new FormData()); } } class Reply extends Base { constructor() { super(...([] as [])); } } const original = Array.prototype[Symbol.iterator]; Object.defineProperty(Array.prototype, Symbol.iterator, {configurable:true, value() { globalThis.FormData = Fixed as unknown as typeof FormData; return original.call(this); }}); return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-new-arg-effect-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } class Reply extends Response { constructor(_ignored?:unknown) { super(new FormData()); } } return new Reply((globalThis.FormData = Fixed as unknown as typeof FormData, 0)).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-child-super-effect-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } class Base extends Response { constructor(_ignored?:unknown) { super(new FormData()); } } class Reply extends Base { constructor() { super((globalThis.FormData = Fixed as unknown as typeof FormData, 0)); } } return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-formdata-replaced-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } globalThis.FormData = Fixed as unknown as typeof FormData; class Reply extends Response { constructor() { super(new FormData()); } } return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-native-replaced-quiet',
    code: "const Native = Response; class Fixed extends Native { constructor(_body: unknown) { super('fixed'); } } globalThis.Response = Fixed as unknown as typeof Response; class Reply extends Response { constructor() { super(new FormData()); } } return new Reply().headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'explicit-response-static-heritage-replaced-quiet',
    code: "class Fixed { readonly headers = { get(_name: string) { return 'fixed'; } }; constructor(_body: unknown) {} } class Reply extends Response { static { Object.setPrototypeOf(this, Fixed); } constructor() { super(new FormData()); } } return new Reply().headers.get('content-type');",
    random: false,
  },
  {
    name: 'explicit-response-heritage-replaced-quiet',
    code: "class Reply extends Response { constructor() { super(new FormData()); } } class Fixed { readonly headers = { get(_name: string) { return 'fixed'; } }; constructor(_body: unknown) {} } Object.setPrototypeOf(Reply, Fixed); return new Reply().headers.get('content-type');",
    random: false,
  },
  {
    name: 'explicit-response-unused-quiet',
    code: "class Reply extends Response { constructor() { super(new FormData()); } } void Reply; return 'fixed';",
    random: false,
  },
  {
    name: 'explicit-response-fixed-text-quiet',
    code: "class Reply extends Response { constructor(_data: FormData) { super('fixed'); } } return new Reply(new FormData()).headers.get('content-type');",
    random: false,
  },
  {
    name: 'explicit-response-shadow-quiet',
    code: "class Response { readonly headers = { get(_name: string) { return 'fixed'; } }; constructor(_body: unknown) {} } class Reply extends Response { constructor() { super(new FormData()); } } return new Reply().headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-form-data-never-serialized-quiet',
    code: "const Data = FormData.bind(null); const data = new Data(); return data.get('field') as string | null;",
    random: false,
  },
  {
    name: 'bound-form-data-source-owned-shadow-quiet',
    code: "class FormData { toString() { return 'fixed'; } } const Data = FormData.bind(null); return new Response(new Data() as unknown as BodyInit).headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-form-data-mutable-alias-replaced-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } let Data = FormData.bind(null); Data = Fixed as unknown as typeof Data; return new Response(new Data() as unknown as BodyInit).headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-form-data-overridden-native-bind-quiet',
    code: "Object.defineProperty(FormData, 'bind', { configurable: true, value: () => class { toString() { return 'fixed'; } } }); const Data = FormData.bind(null); return new Response(new Data()).headers.get('content-type');",
    random: false,
    priorPrivate: true,
  },
  {
    name: 'bound-form-data-second-bind-fixed-value-quiet',
    code: "class Fixed { toString() { return 'fixed'; } } const First = FormData.bind(null); Object.defineProperty(First, 'bind', { configurable: true, value: () => Fixed }); const Data = First.bind(null); return new Response(new Data()).headers.get('content-type');",
    random: false,
  },
  {
    name: 'mutable-bound-response-replaced-fixed-text-quiet',
    code: "let Reply = Response.bind(null); Reply = Response.bind(null, 'fixed') as typeof Reply; return new Reply(new FormData()).headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-response-captured-text-ignores-form-data-at-invocation-quiet',
    code: "const Reply = Response.bind(null, 'fixed'); return new Reply(new FormData() as unknown as ResponseInit).headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-response-text-body-quiet',
    code: "const Reply = Response.bind(null); return new Reply('fixed').headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-response-twice-retains-earlier-arguments',
    code: "const First = Response.bind(null, 'fixed'); const Second = First.bind(null, new FormData() as unknown as ResponseInit); return new Second().headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-source-owned-response-shadow-quiet',
    code: "class Response { readonly headers = { get(_name: string) { return 'fixed'; } }; constructor(_body: unknown) {} } const Reply = Response.bind(null); return new Reply(new FormData() as unknown as ResponseInit).headers.get('content-type');",
    random: false,
  },
  {
    name: 'bound-function-not-invoked-quiet',
    code: "const Reply = Response.bind(null, new FormData()); void Reply; return 'fixed';",
    random: false,
  },
  {
    name: 'response-direct-text-spread-quiet',
    code: "return new Response(...(['fixed'] as const)).headers.get('content-type');",
    random: false,
  },
  {
    name: 'request-direct-text-options-spread-quiet',
    code: "return new Request(...(['https://example.com/', { method: 'POST', body: 'fixed' }] as const)).headers.get('content-type');",
    random: false,
  },
  {
    name: 'serializer-subclass-explicit-constructor-fixed-text-quiet',
    code: "class Reply extends Response { constructor(_body: FormData) { super('fixed'); } } return new Reply(new FormData()).headers.get('content-type');",
    random: false,
  },
  {
    name: 'getter-spread-later-setter-clears-multipart-body-quiet',
    code: "return new Request('https://example.com/', { method: 'POST', ...{ get body() { return new FormData(); } }, ...{ set body(_value: FormData) {} } }).headers.get('content-type');",
    random: false,
  },
  {
    name: 'form-data-boundary-source-owned-form-data-shadow-quiet',
    code: "class FormData { toString() { return 'fixed'; } } const Data = FormData; return new Response(new Data() as unknown as BodyInit).headers.get('content-type');",
    random: false,
  },
  {
    name: 'form-data-boundary-source-owned-response-shadow-quiet',
    code: "class Response { readonly headers = { get(_name: string) { return 'fixed'; } }; constructor(_body: unknown) {} } const Data = FormData; return new Response(new Data()).headers.get('content-type');",
    random: false,
  },
  {
    name: 'form-data-boundary-native-constructor-alias-with-text-body-quiet',
    code: "const Data = FormData; void Data; return new Response('fixed').headers.get('content-type');",
    random: false,
  },
  {
    name: 'form-data-boundary-readonly-aliased-form-data-without-serialization-quiet',
    code: "const Data = FormData; const body = new Data(); return body.get('field') as string | null;",
    random: false,
  },
  {
    name: 'reflected-response-fixed-text-quiet',
    code: "return Reflect.construct(Response, ['fixed']).headers.get('content-type');",
    random: false,
  },
];

describe('minimal reflected multipart child admission', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['MULTIPART_MINIMAL_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const reader = `export function shown() { ${row.code} }`;
    const modules: Record<string, string> = {
      'multipart-reader.ts': reader,
      'components/multipart-stamp.reactive.tsx': [
        "import { shown } from '@/multipart-reader';",
        'export default function MultipartStamp() { return <span>{shown()}</span>; }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { cookies } from 'next/headers';",
        "import MultipartStamp from '@/components/multipart-stamp.reactive';",
        'export default async function Layout({ children }: { children: ReactNode }) {',
        "  const viewer = (await cookies()).get('viewer')?.value ?? '';",
        '  return <section data-viewer={viewer}><MultipartStamp />{children}</section>;',
        '}',
      ].join('\n'),
    };
    const app = await application(modules);
    apps.push(app);
    const files = Object.keys(modules).map((file) => path.join(app.src, file));
    using api = openTypeScript(app.root);
    using program = api.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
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
        `const source = ${JSON.stringify(reader)};`,
        "const text = stripTypeScriptTypes(source, { mode: 'strip' });",
        "const { shown } = await import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));",
        witnessRun(row),
        'const values = [run(), run()];',
        'const boundaries = values.map((value) => typeof value === "string" && value.toLowerCase().startsWith("multipart/form-data;") ? value.split("boundary=", 2)[1] ?? null : null);',
        'console.log(JSON.stringify({ values, boundaries, same: values[0] === values[1] }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly values: readonly unknown[];
      readonly boundaries: readonly (string | null)[];
      readonly same: boolean;
    };

    expect(witnessed.values).toHaveLength(2);
    expect(
      witnessed.boundaries.map((value) => typeof value === 'string' && value.length > 0),
    ).toStrictEqual([row.random, row.random]);
    expect(witnessed.same).toBe(!row.random);

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/multipart-stamp'];
    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      child,
      refusals: compiled.refusals,
      nativeRandomBoundary: row.random,
      expectedChildPrivate: row.random || (row.priorPrivate ?? false),
      priorPrivate: row.priorPrivate ?? false,
      routeScope: 'intentionally private from its own cookies read for every row',
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board?.shared).toBe(false);
    expect({
      shareable: child?.shareable,
      multipartReason: child?.unshared?.includes('multipart boundary') ?? false,
    }).toStrictEqual({
      shareable: !row.random && row.priorPrivate !== true,
      multipartReason: row.random && row.uncertainFormData !== true,
    });
  });
});
