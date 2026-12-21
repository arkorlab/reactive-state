import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
    const bridge = output(all.result, all.app, 'operation-preparation.mjs');

    expect(reexport).toContain('export { appSession as session } from "@/session";');
    expect(reexport).toContain('export { applySessionChange as sessionChange } from "@/session";');
    expect(reexport).toContain('export async function prepareOperation(');
    expect(reexport).toContain('(await import("./operation-preparation.mjs")).prepareOperation;');
    expect(bridge).toContain('export { prepareOperation as prepareOperation } from "@/session";');
    expect(output(all.result, all.app, 'operation-preparation.d.mts')).toBe(bridge);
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
    await mkdir(app.out);
    await writeFile(
      path.join(app.out, 'operation-preparation.cjs'),
      "exports.prepareOperation = () => 'other preparation';\n",
      { flag: 'wx' },
    );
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

    expect([generated.error, generated.status]).toStrictEqual([undefined, 0]);

    // The action's name takes the stem of the first bridge, which the build holds one of alone, so
    // the bridge moves on. The explicit .mjs import leaves the .cjs module alone.
    await expect(written(app)).resolves.toContain('import("./operation-preparation$2.mjs")');

    const run = node(
      [
        "import { prepareOperation, session } from './.reactive/request-session.ts';",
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
    expect(none.result.outputs.has(path.join(none.app.out, 'operation-preparation.mjs'))).toBe(
      false,
    );
    expect(none.result.outputs.has(path.join(none.app.out, 'operation-preparation.d.mts'))).toBe(
      false,
    );
  });

  it('preserves handwritten output paths and reuses the generated preparation module', async () => {
    const app = await application();
    apps.push(app);
    const writtenHook = path.join(app.out, 'operation-preparation.mjs');
    const writtenVariant = path.join(app.out, 'Operation-Preparation$2.d.mts');
    const writtenModule = path.join(app.out, 'operation-preparation$3.mts');
    const writtenText = 'export function prepareOperation() { return null; }\n';
    const writtenType = 'export declare function prepareOperation(): null;\n';
    await mkdir(app.out);
    await writeFile(writtenHook, writtenText, { flag: 'wx' });
    await writeFile(writtenVariant, writtenType, { flag: 'wx' });
    await writeFile(writtenModule, writtenText, { flag: 'wx' });
    await mkdir(path.join(app.out, 'operation-preparation$4.mjs'));
    const options = {
      api,
      appDir: app.appDir,
      outDir: app.out,
      prepareOperation: './operation-preparation.mjs#prepareOperation',
      session: '@/session#appSession',
      srcDir: app.src,
    };
    const first = compileApp(options);

    expect(first.refusals).toStrictEqual([]);
    expect(first.outputs.has(writtenHook)).toBe(false);
    expect(first.outputs.has(path.join(app.out, 'operation-preparation$2.d.mts'))).toBe(false);
    expect(output(first, app, 'request-session.ts')).toContain(
      'import("./operation-preparation$5.mjs")',
    );

    for (const name of ['operation-preparation$5.mjs', 'operation-preparation$5.d.mts']) {
      await writeFile(path.join(app.out, name), output(first, app, name), { flag: 'wx' });
    }
    const second = compileApp(options);

    expect(second.refusals).toStrictEqual([]);
    expect(second.outputs).toStrictEqual(first.outputs);
    await expect(
      Promise.all(
        [writtenHook, writtenVariant, writtenModule].map((file) => readFile(file, 'utf8')),
      ),
    ).resolves.toStrictEqual([writtenText, writtenType, writtenText]);
  });

  it('is named by the command line’s --prepare-operation', () => {
    expect(ran.status).toBe(0);
    expect(ran.written).toContain('export async function prepareOperation(');
    expect(ran.written).toContain(
      '(await import("./operation-preparation.mjs")).prepareOperation;',
    );
    expect(ran.written).toContain('export { appSession as session } from "@/session";');
    expect(ran.written).not.toContain('as sessionChange }');
  });

  it('checks the same preparation output beside components with the same stem', async () => {
    const app = await application({
      'operation-preparation.reactive.tsx': [
        'export default function Example() {',
        '  return <p>Preparation fixture</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const args = [
      app.src,
      '--out',
      app.out,
      '--app',
      app.appDir,
      '--session',
      '@/session#appSession',
      '--prepare-operation',
      '@/session#prepareOperation',
    ];
    const first = cli(...args);

    expect([first.error, first.status]).toStrictEqual([undefined, 0]);
    await expect(
      readFile(path.join(app.out, 'operation-preparation.root.tsx'), 'utf8'),
    ).resolves.toContain('export default');
    await expect(written(app)).resolves.toContain('import("./operation-preparation.mjs")');

    const checked = cli(...args, '--check');

    expect([checked.error, checked.status]).toStrictEqual([undefined, 0]);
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
