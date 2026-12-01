import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Compiled, compileApp, openTypeScript } from '../src/compiler/index.ts';
import { loaderOptions, projectOfLoader, withReactiveState } from '../src/next/config.ts';
import {
  application,
  type Application,
  cli,
  node,
  output,
  removed,
  source,
  typeCheck,
} from './fixtures/application.ts';

/**
 * How the application names its preparation of an operation: the compile's `--prepare-operation`
 * and `withReactiveState`'s `prepareOperation`. The compile puts the function that loads it beside
 * the session source and change applier, and hands that function to each stub's `operate`.
 */

// A whole compile of the fixture runs well past vitest's five seconds on a loaded machine.
vi.setConfig({ hookTimeout: 300_000, testTimeout: 300_000 });

interface Compile {
  readonly app: Application;
  readonly result: Compiled;
}

/** The text of the first `'use server'` module's stub the compile wrote. */
function actionOf({ app, result }: Compile): string {
  for (const [file, text] of result.outputs) {
    if (path.relative(app.out, file).startsWith('actions')) {
      return text;
    }
  }
  throw new Error('The compile wrote no stub.');
}

/** The session module the command line wrote, or nothing where it wrote none. */
async function written(app: Application): Promise<string> {
  try {
    return await readFile(path.join(app.out, 'request-session.ts'), 'utf8');
  } catch {
    return '';
  }
}

describe('the preparation of an operation', () => {
  let api: API;
  const apps: Application[] = [];
  let all: Compile;
  let none: Compile;
  let ran: { readonly status: number | null; readonly written: string };

  async function compiled(options: {
    readonly session?: string;
    readonly sessionChange?: string;
    readonly prepareOperation?: string;
  }): Promise<Compile> {
    const app = await application();
    apps.push(app);
    return {
      app,
      result: compileApp({ api, appDir: app.appDir, outDir: app.out, srcDir: app.src, ...options }),
    };
  }

  beforeAll(async () => {
    api = openTypeScript();
    all = await compiled({
      prepareOperation: '@/session#prepareOperation',
      session: '@/session#appSession',
      sessionChange: '@/session#applySessionChange',
    });
    none = await compiled({ session: '@/session#appSession' });
    const app = await application();
    apps.push(app);
    const run = cli(
      app.src,
      '--out',
      app.out,
      '--app',
      app.appDir,
      '--session',
      '@/session#appSession',
      '--prepare-operation',
      '@/session#prepareOperation',
    );
    ran = { status: run.status, written: await written(app) };
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const app of apps.splice(0)) {
      await removed(app);
    }
  });

  it('is wrapped beside the session source and the change applier', () => {
    expect(all.result.refusals).toStrictEqual([]);

    const reexport = output(all.result, all.app, 'request-session.ts');

    expect(reexport).toContain('export { appSession as session } from "@/session";');
    expect(reexport).toContain('export { applySessionChange as sessionChange } from "@/session";');
    expect(reexport).toContain('export async function prepareOperation(');
    expect(reexport).toContain('(await import("./operation-preparation")).prepareOperation;');
    expect(output(all.result, all.app, 'operation-preparation.ts')).toContain(
      'export { prepareOperation as prepareOperation } from "@/session";',
    );
  });

  it('is handed to each stub’s operate, beside the others', () => {
    const stub = actionOf(all);

    expect(stub).toContain(
      "import { prepareOperation as prepareOperation$ } from '../request-session';",
    );
    expect(stub).toContain(
      'session: session$, sessionChange: sessionChange$, prepareOperation: prepareOperation$ }) as Promise',
    );
  });

  it('loads the preparation module only when the generated hook is called', async () => {
    const settings = await source('components/publication-settings.reactive.tsx');
    const app = await application({
      'components/publication-settings.reactive.tsx': settings.replace(
        '@/actions/publication',
        '@/Operation-Preparation',
      ),
      'Operation-Preparation.ts': await source('actions/publication.ts'),
      'prepare.ts': [
        "console.log('preparation module loaded');",
        "export function then(): string { return 'prepared'; }",
      ].join('\n'),
      'operation-session.ts': [
        'export function appSession(): null {',
        "  console.log('session read');",
        '  return null;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const generated = cli(
      app.src,
      '--out',
      app.out,
      '--app',
      app.appDir,
      '--session',
      '../src/operation-session.ts#appSession',
      '--prepare-operation',
      '../src/prepare.ts#then',
    );

    expect(generated.error).toBeUndefined();
    expect(generated.status).toBe(0);

    // Resolve the generated sibling as Next does when running it directly in Node.
    const run = node(
      [
        "import { registerHooks } from 'node:module';",
        'registerHooks({ resolve(specifier, context, nextResolve) {',
        "  const file = specifier === './operation-preparation$2' ? specifier + '.ts' : specifier;",
        '  return nextResolve(file, context);',
        '} });',
        "const { prepareOperation, session } = await import('./.reactive/request-session.ts');",
        'await session();',
        "console.log(await prepareOperation({ args: [], module: 'actions/items', name: 'add' }));",
      ].join('\n'),
      app.root,
    );

    expect(run.error).toBeUndefined();
    expect(run.status).toBe(0);
    expect(run.stdout.trim().split('\n')).toStrictEqual([
      'session read',
      'preparation module loaded',
      'prepared',
    ]);

    const checked = typeCheck(app);

    expect(checked.error).toBeUndefined();
    expect(checked.stdout).toBe('');
    expect(checked.status).toBe(0);
  });

  it('adds nothing to a stub where none is named', () => {
    const stub = actionOf(none);

    expect(stub).not.toContain('prepareOperation');
    expect(output(none.result, none.app, 'request-session.ts')).not.toContain('prepareOperation');
    expect(none.result.outputs.has(path.join(none.app.out, 'operation-preparation.ts'))).toBe(
      false,
    );
  });

  it('is named by the command line’s --prepare-operation', () => {
    expect(ran.status).toBe(0);
    expect(ran.written).toContain('export async function prepareOperation(');
    expect(ran.written).toContain('(await import("./operation-preparation")).prepareOperation;');
    expect(ran.written).toContain('export { appSession as session } from "@/session";');
    expect(ran.written).not.toContain('as sessionChange }');
  });

  it('is refused where it names no export', () => {
    const result = compileApp({
      api,
      appDir: 'app',
      outDir: '.reactive',
      prepareOperation: '@/session',
      srcDir: 'src',
    });

    expect(result.refusals.map((refusal) => refusal.message)).toStrictEqual([
      expect.stringContaining('names no operation preparation'),
    ]);
    expect(result.refusals[0]?.message).toContain('@/session#prepareOperation');
  });

  it('is an option of withReactiveState, handed to the compile', () => {
    const options = {
      prepareOperation: '@/reactive/session#prepareOperation',
      session: '@/reactive/session#appSession',
    };

    expect(loaderOptions(options)).toMatchObject(options);
    expect(projectOfLoader(loaderOptions(options))).toMatchObject(options);
    expect(withReactiveState({}, options)).toBeDefined();
  });
});
