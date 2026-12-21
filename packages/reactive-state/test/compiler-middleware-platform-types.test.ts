import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript, writeOutputs } from '../src/compiler/index.ts';
import { application, type Application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const GENERATED = 'middleware/app/boards/[projectId].envelope.ts';
const CASES = [
  {
    name: 'a runtime Response value after next',
    imported: 'Response',
    declarations: 'export const Response = { label: "value" };',
    before: '',
    after: 'response.headers.set("X-Value", Response.label);',
  },
  {
    name: 'a runtime Request value before next',
    imported: 'Request',
    declarations: 'export const Request = { label: "X-Source" };',
    before: 'const value = context.request.headers.get(Request.label) ?? "none";',
    after: 'response.headers.set("X-Value", value);',
  },
  {
    name: 'an imported Response class is not the platform type',
    imported: 'Response',
    declarations: 'export class Response { static label = "class"; own = true; }',
    before: '',
    after: 'response.headers.set("X-Value", Response.label);',
  },
  {
    name: 'an imported Request class is not the platform type',
    imported: 'Request',
    declarations: 'export class Request { static label = "X-Source"; own = true; }',
    before: 'const value = context.request.headers.get(Request.label) ?? "none";',
    after: 'response.headers.set("X-Value", value);',
  },
  {
    name: 'generated aliases avoid source import names and suffixes',
    imported: 'Response, PlatformArguments, PlatformResponse, PlatformResponse$2',
    declarations:
      'export class Response { static label = "class"; own = true; } export const PlatformArguments = "args"; export const PlatformResponse = "first"; export const PlatformResponse$2 = "second";',
    before: '',
    after:
      'response.headers.set("X-Value", Response.label + PlatformArguments + PlatformResponse + PlatformResponse$2);',
  },
  {
    name: 'a source namespace called globalThis keeps its identity',
    imported: 'Response',
    namespace: true,
    declarations: 'export class Response { static label = "class"; own = true; }',
    before: '',
    after: 'response.headers.set("X-Value", Response.label + globalThis.Response.label);',
  },
  {
    name: 'already aliased source values keep their names',
    imported: 'Response as OwnResponse, Request as OwnRequest',
    declarations:
      'export const Response = { label: "value" }; export const Request = { label: "X-Source" };',
    before: 'const value = context.request.headers.get(OwnRequest.label) ?? "none";',
    after: 'response.headers.set("X-Value", value + OwnResponse.label);',
  },
  {
    name: 'an ordinary response keeps its platform type',
    imported: 'label',
    declarations: 'export const label = "value";',
    before: '',
    after: 'response.headers.set("X-Value", label);',
  },
  {
    name: 'a Request value used only after next needs no context type',
    imported: 'Request',
    declarations: 'export const Request = { label: "value" };',
    before: '',
    after: 'response.headers.set("X-Value", Request.label);',
  },
] as const;

interface NativeAnswer {
  readonly body: string;
  readonly header: string | null;
}

/** Source and emitted envelopes keep the same imported values and actual platform request/response. */
function nativeAnswers(app: Application): {
  readonly source: NativeAnswer;
  readonly generated: NativeAnswer;
} {
  const paths = path.join(import.meta.dirname, '../src/authority/paths.ts');
  const ran = node(
    [
      `import { registerPaths } from ${JSON.stringify(paths)};`,
      `registerPaths(${JSON.stringify(app.tsconfig)});`,
      `const { default: source } = await import(${JSON.stringify(path.join(app.src, FILE))});`,
      `const envelope = await import(${JSON.stringify(path.join(app.out, GENERATED))});`,
      'const context = { request: new Request("https://example.com/", { headers: { "X-Source": "source" } }), params: {} };',
      'const original = await source(context, async () => new Response("ready"));',
      'const response = new Response("ready");',
      'const locals = envelope.before === undefined ? {} : await envelope.before(context);',
      'await envelope.after(locals, response);',
      'process.stdout.write(JSON.stringify({ source: { body: await original.text(), header: original.headers.get("X-Value") }, generated: { body: await response.text(), header: response.headers.get("X-Value") } }));',
    ].join('\n'),
    app.root,
  );

  expect(ran.stderr).toBe('');
  expect(ran.status).toBe(0);

  return JSON.parse(ran.stdout) as {
    readonly source: NativeAnswer;
    readonly generated: NativeAnswer;
  };
}

describe('generated middleware platform annotations preserve source imports', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const { imported, declarations, before, after } = item;
    const app = await application({
      'platform-values.ts': declarations,
      [FILE]: [
        "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
        `import { ${imported} } from '@/platform-values';`,
        'namespace' in item ? "import * as globalThis from '@/platform-values';" : '',
        'export default (async (context, next) => {',
        `  ${before}`,
        '  const response = await next();',
        `  ${after}`,
        '  return response;',
        '}) satisfies RouteMiddleware;',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);
    const source = path.join(app.src, FILE);
    const generated = path.join(app.out, GENERATED);
    using checker = openTypeScript(app.root);
    using program = checker.createProgram([source, generated], {
      allowImportingTsExtensions: true,
      jsx: JsxEmit.ReactJSX,
      lib: [
        'lib.es2024.d.ts',
        'lib.esnext.disposable.d.ts',
        'lib.dom.d.ts',
        'lib.dom.iterable.d.ts',
      ],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: ['node'],
    });
    const diagnostics = (file: string) => {
      return [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
      ].map(({ code, text }) => ({ code, text }));
    };

    expect(diagnostics(source)).toStrictEqual([]);
    expect(diagnostics(generated)).toStrictEqual([]);

    const answers = nativeAnswers(app);

    expect(answers.source.body).toBe('ready');
    expect(answers.source.header).not.toBeNull();
    expect(answers.generated).toStrictEqual(answers.source);
  });
});
