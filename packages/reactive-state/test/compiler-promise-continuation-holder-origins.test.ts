import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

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
  readonly priorPrivate?: boolean;
  readonly expectedPrivate?: boolean;
  readonly conservativePrivate?: boolean;
}

/**
 * How long the chains the guard rows read are, each step once. Of `named` steps the reason still
 * names the holder; of one more, the reading of what a write may reach of a native global gives the
 * chain up, on main too, and the route is private of `Object.prototype` instead
 * (`writesBetweenCalls` reads both).
 */
const GUARD = { named: 9, steps: 10 } as const;

/** Native omitted handlers preserve fulfillments while application replacements retain their source boundary. */
const CASES: readonly Case[] = [
  {
    name: 'reported-awaited-then-without-handler-retains-holder',
    body: 'const result = await Promise.resolve(holder).then(); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-explicit-undefined-handler-retains-holder',
    body: 'const result = await Promise.resolve(holder).then(undefined); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-void-zero-handler-retains-holder',
    body: 'const result = await Promise.resolve(holder).then(void 0); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-constant-undefined-handler-retains-holder',
    body: 'const absent = undefined; const result = await Promise.resolve(holder).then(absent); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-rejection-handler-does-not-replace-fulfillment',
    body: "const result = await Promise.resolve(holder).then(undefined, () => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'then-finally-then-native-chain-retains-holder',
    body: 'const result = await Promise.resolve(holder).then().finally(() => {}).then(); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-catch-undefined-preserves-fulfillment',
    body: 'const result = await Promise.resolve(holder).catch(undefined); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-empty-finalizer-preserves-fulfillment',
    body: 'const result = await Promise.resolve(holder).finally(() => {}); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'saved-continuation-fulfillment-retains-holder',
    body: 'const pending = Promise.resolve(holder).then(); const result = await pending; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'continued-selected-literal-member-retains-holder',
    body: 'const result = (await Promise.resolve({ kept: holder }).then()).kept; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'nested-native-resolve-then-retains-holder',
    body: 'const result = await Promise.resolve(Promise.resolve(holder)).then(); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'source-owned-promise-then-fresh-result-quiet',
    body: "const Promise = { resolve(_value: typeof holder) { return { then() { return { current: '' }; } }; } }; const result = await Promise.resolve(holder).then(); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'existing-direct-resolve-private-pin',
    body: 'const result = await Promise.resolve(holder); result.current = id;',
    changed: true,
    identity: true,
    priorPrivate: true,
  },
  {
    name: 'finally-passes-then-answer',
    body: 'const result = await Promise.resolve(0).then(() => holder).finally(() => {}); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-passes-catch-answer',
    body: 'const result = await Promise.reject(0).catch(() => holder).finally(() => {}); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-passes-answer-to-then',
    body: 'const result = await Promise.resolve(0).then(() => holder).finally(() => {}).then((value) => value); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-passes-selected-member',
    body: 'const result = (await Promise.resolve(0).then(() => ({ kept: holder })).finally(() => {})).kept; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-working-callback',
    body: 'const result = await Promise.resolve(holder).finally(() => { String(id); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-named-callback',
    body: 'const done = () => { String(id); }; const result = await Promise.resolve(holder).finally(done); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-working-callback-to-then',
    body: 'const result = await Promise.resolve(holder).finally(() => { String(id); }).then((value) => value); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-throwing-callback',
    body: "const result = await Promise.resolve(holder).finally(() => { if (id === '') throw new Error('never'); }); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'finally-twice',
    body: 'const result = await Promise.resolve(0).then(() => holder).finally(() => {}).finally(() => { String(id); }); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-saved-step',
    body: 'const pending = Promise.resolve(0).then(() => holder).finally(() => {}); const result = await pending; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-fresh-receiver-quiet',
    body: "const result = await Promise.resolve(0).then(() => ({ current: '' })).finally(() => { String(id); }); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    // A handler's formal and its answer each read the step before it: read anew each time, a chain
    // of ten steps was read 2^10 times and the compile ran for minutes.
    name: 'identity-chain-read-once',
    body: `const result = await Promise.resolve(holder)${'.then((value) => value)'.repeat(GUARD.steps)}; result.current = id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'identity-chain-names-holder',
    body: `const result = await Promise.resolve(holder)${'.then((value) => value)'.repeat(GUARD.named)}; result.current = id;`,
    changed: true,
    identity: true,
  },
  {
    name: 'catch-passes-resolve-input',
    body: "const result = await Promise.resolve(holder).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'catch-passes-then-answer',
    body: "const result = await Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'catch-named-handler',
    body: "const report = () => ({ current: '' }); const result = await Promise.resolve(0).then(() => holder).catch(report); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'catch-passes-answer-to-then',
    body: "const result = await Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })).then((value) => value); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'catch-twice',
    body: "const result = await Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'catch-saved-step',
    body: "const pending = Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })); const result = await pending; result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'catch-selected-member',
    body: "const result = (await Promise.resolve(0).then(() => ({ kept: holder })).catch(() => ({ kept: { current: '' } }))).kept; result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'catch-undefined-passes-then-answer',
    body: 'const result = await Promise.resolve(0).then(() => holder).catch(undefined); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-omitted-passes-then-answer',
    body: 'const result = await Promise.resolve(0).then(() => holder).then(); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-undefined-passes-then-answer',
    body: 'const result = await Promise.resolve(0).then(() => holder).then(undefined); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-null-passes-then-answer',
    body: 'const result = await Promise.resolve(0).then(() => holder).then(null); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-void-passes-then-answer',
    body: 'const result = await Promise.resolve(0).then(() => holder).then(void 0); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-rejection-only-passes-answer',
    body: "const result = await Promise.resolve(0).then(() => holder).then(undefined, () => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'finally-working-then-omitted',
    body: 'const result = await Promise.resolve(holder).finally(() => { String(id); }).then(); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finally-then-omitted-after-answer',
    body: 'const result = await Promise.resolve(0).then(() => holder).finally(() => {}).then(); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-finally',
    body: 'const result = await Promise.all([Promise.resolve(holder)]).finally(() => {}); result[0].current = id;',
    changed: true,
    identity: false,
  },
  {
    name: 'batch-catch',
    body: "const result = await Promise.all([Promise.resolve(holder)]).catch(() => [{ current: '' }]); result[0].current = id;",
    changed: true,
    identity: false,
  },
  {
    name: 'batch-then-omitted',
    body: 'const result = await Promise.all([Promise.resolve(holder)]).then(); result[0].current = id;',
    changed: true,
    identity: false,
  },
  {
    name: 'catch-handler-answer-holder',
    body: 'const result = await Promise.reject(0).catch(() => holder); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'then-rejection-handler-answer-holder',
    body: 'const result = await Promise.reject(0).then(undefined, () => holder); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'catch-unrun-handler-answers-holder',
    body: "const result = await Promise.resolve({ current: '' }).catch(() => holder); result.current = id;",
    changed: false,
    identity: false,
    expectedPrivate: true,
    conservativePrivate: true,
  },
  {
    name: 'then-unrun-rejection-handler-holder',
    body: "const result = await Promise.resolve({ current: '' }).then(undefined, () => holder); result.current = id;",
    changed: false,
    identity: false,
    expectedPrivate: true,
    conservativePrivate: true,
  },
  {
    name: 'catch-fresh-both-quiet',
    body: "const result = await Promise.resolve(0).then(() => ({ current: '' })).catch(() => ({ current: '' })); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'then-rejection-only-fresh-quiet',
    body: "const result = await Promise.resolve(0).then(() => ({ current: '' })).then(undefined, () => ({ current: '' })); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'batch-fresh-catch-quiet',
    body: "const result = await Promise.all([Promise.resolve({ current: '' })]).catch(() => [{ current: '' }]); result[0].current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'batch-then-answer',
    body: 'const result = await Promise.all([Promise.resolve(0)]).then(() => holder); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-then-formal',
    body: 'const result = await Promise.all([Promise.resolve(holder)]).then((values) => values[0]); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-race-then-formal',
    body: 'const result = await Promise.race([Promise.resolve(holder)]).then((value) => value); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-any-then-formal',
    body: 'const result = await Promise.any([Promise.resolve(holder)]).then((value) => value); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-settled-then-value',
    body: 'const result = await Promise.allSettled([Promise.resolve(holder)]).then((results) => (results[0] as PromiseFulfilledResult<typeof holder>).value); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-then-selected-member',
    body: 'const result = await Promise.all([Promise.resolve({ kept: holder })]).then((values) => values[0].kept); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-then-formal-catch',
    body: "const result = await Promise.all([Promise.resolve(holder)]).then((values) => values[0]).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'batch-then-answer-finally',
    body: 'const result = await Promise.all([Promise.resolve(0)]).then(() => holder).finally(() => {}); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-catch-then-formal',
    body: "const result = await Promise.all([Promise.resolve(holder)]).catch(() => [{ current: '' }]).then((values) => values[0]); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'batch-then-then-formal',
    body: 'const result = await Promise.all([Promise.resolve(holder)]).then((values) => values).then((values) => values[0]); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-saved-then-answer',
    body: 'const pending = Promise.all([0]); const result = await pending.then(() => holder); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'saved-start-then-answer',
    body: 'const pending = Promise.resolve(0); const result = await pending.then(() => holder); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-formal-write-in-handler',
    body: 'let result: unknown; await Promise.all([Promise.resolve(holder)]).then((values) => { result = values[0]; values[0].current = id; });',
    changed: true,
    identity: true,
  },
  {
    name: 'batch-fresh-then-formal-quiet',
    body: "const result = await Promise.all([Promise.resolve({ current: '' })]).then((values) => values[0]); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'batch-fresh-reject-catch-quiet',
    body: "const result = await Promise.all([Promise.reject({ current: '' })]).catch((reason) => reason); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'earlier-read-catch-step',
    body: "const first = await Promise.resolve(1); void first; const result = await Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-read-finally-step',
    body: 'const first = await Promise.resolve(1); void first; const result = await Promise.resolve(0).then(() => holder).finally(() => {}); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-read-then-answer',
    body: 'const first = await Promise.resolve(1); void first; const result = await Promise.resolve(0).then(() => 1).then(() => holder); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-read-then-formal',
    body: 'const first = await Promise.resolve(1); void first; const result = await Promise.resolve(holder).then((value) => value); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-read-batch-formal',
    body: 'const first = await Promise.resolve(1); void first; const result = await Promise.all([Promise.resolve(holder)]).then((values) => values[0]); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-read-reject-formal',
    body: 'const first = await Promise.resolve(1); void first; const result = await Promise.reject(holder).catch((reason) => reason); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-read-reject-hop-formal',
    body: 'const first = await Promise.resolve(1); void first; const result = await Promise.reject(holder).then(() => 0).catch((reason) => reason); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-batch-catch-step',
    body: "const both = await Promise.all([Promise.resolve(1)]); void both; const result = await Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-construction-catch-step',
    body: "const made = await new Promise<number>((resolve) => { resolve(1); }); void made; const result = await Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-handed-catch-step',
    body: "const use = (given: PromiseConstructor) => given.name; void use(Promise); const result = await Promise.resolve(0).then(() => holder).catch(() => ({ current: '' })); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'batch-saved-inner-read-formal',
    body: 'const pending = Promise.all([Promise.resolve(holder)]); const result = await pending.then((values) => values[0]); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'earlier-read-catch-fresh-quiet',
    body: "const first = await Promise.resolve(1); void first; const result = await Promise.resolve(0).then(() => ({ current: '' })).catch(() => ({ current: '' })); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'earlier-read-reject-fresh-quiet',
    body: "const first = await Promise.resolve(1); void first; const result = await Promise.reject({ current: '' }).catch((reason) => reason); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'earlier-read-shadow-quiet',
    body: "const first = await globalThis.Promise.resolve(1); void first; const Promise = { resolve(_value: typeof holder) { return { then() { return { current: '' }; } }; } }; const result = await Promise.resolve(holder).then(); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    // Known precision gap: the chain is read by who its start is named, with no proof that nothing
    // replaced a native before it, so a program that does replace `Promise.resolve` is read as one
    // that did not. The native run writes nothing; the proof kept this row shared.
    name: 'replaced-resolve-fresh-conservative',
    body: "const original = Promise.resolve; Promise.resolve = ((_value: unknown) => original.call(Promise, { current: '' })) as never; const result: any = await Promise.resolve(holder).then((value) => value); Promise.resolve = original; result.current = id;",
    changed: false,
    identity: false,
    expectedPrivate: true,
    conservativePrivate: true,
  },
];

describe('native Promise continuations retain fulfilled holder origins', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['PROMISE_CONTINUATION_ROUTE_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
    const modules: readonly (readonly [string, string])[] = [
      [
        'viewer-holder.ts',
        "export function holder() {} holder.current = ''; holder.primitive = 'fixed';",
      ],
      [
        'viewer-store.ts',
        [
          "import { holder } from '@/viewer-holder';",
          `export async function rememberViewer(id: string) { ${row.body} return (result as unknown) === holder; }`,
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
        '  return <section data-viewer={holder.current}>{children}</section>;',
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
        'const before = holder.current;',
        "const identity = await rememberViewer('private');",
        'console.log(JSON.stringify({ before, after: holder.current, identity }));',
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

    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      refusals: compiled.refusals,
      expectedPrivate,
      nativeChanged: row.changed,
      conservativePrivate: row.conservativePrivate ?? false,
      priorPrivate: row.priorPrivate ?? false,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: writesBetweenCalls(board?.private),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
