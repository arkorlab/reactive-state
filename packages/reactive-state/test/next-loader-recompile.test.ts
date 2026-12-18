import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp, WATCH_FILES } from './support/no-authority-app.ts';

/**
 * The loader, in `next dev` of an application that runs no authority through the adapter, which
 * gives it the directory Next.js runs in (`devProjectDir`): it compiles the application before it
 * answers an import of a component's source — skipped where nothing the compile reads changed — and
 * tells Turbopack each file the compile read (`addDependency`), whose change runs it again, a
 * refusal's too; so an edit of a component, of a custom hook or of a helper is compiled as Next.js
 * reloads the component. Of no such option — a production build, or `next dev` after the CLI — it
 * answers at once, and compiles nothing.
 */

// A compile of its own in each test, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

/** The context Turbopack's loader runner calls the loader with, of what it reads. */
interface LoaderContext {
  readonly resourcePath: string;
  readonly getOptions: () => Readonly<Record<string, string>>;
  readonly addDependency: (file: string) => void;
}

/** The loader, as Turbopack's loader runner requires it: it awaits a promise the loader answers. */
const loader = createRequire(import.meta.url)('../src/next/loader.cjs') as (
  this: LoaderContext,
) => string | Promise<string>;

const COUNTER = 'components/counter.reactive.tsx';
const ENTRY = 'export { default } from "../../.reactive/components/counter.root.tsx";\n';

/** What the loader answered, whether it answered a promise, and each file it said it read. */
interface Loaded {
  readonly result?: string;
  readonly error?: unknown;
  readonly deferred: boolean;
  readonly dependencies: readonly string[];
}

/**
 * What the loader answers of the counter of `app`, under `more` of the options: of `next dev`
 * through the adapter, of the directory Next.js runs in, unless said.
 */
async function loaded(app: Application, more?: Readonly<Record<string, string>>): Promise<Loaded> {
  const dependencies: string[] = [];
  const told = more ?? { devProjectDir: app.root };
  const options = { authority: 'off', out: '.reactive', root: app.root, src: 'src', ...told };
  const context: LoaderContext = {
    addDependency: (each) => {
      dependencies.push(each);
    },
    getOptions: () => options,
    resourcePath: path.join(app.src, COUNTER),
  };
  const answered = loader.call(context);
  const deferred = typeof answered !== 'string';
  try {
    return { deferred, dependencies, result: await answered };
  } catch (error) {
    return { deferred, dependencies, error };
  }
}

describe('the loader, in development of an application that runs no authority', () => {
  const apps: Application[] = [];

  /** An application of no compiled outputs, which the suite removes after it. */
  async function made(): Promise<Application> {
    const app = await noAuthorityApp(PACKAGE, WATCH_FILES);
    apps.push(app);
    return app;
  }

  afterAll(async () => {
    for (const each of apps.splice(0)) {
      await removed(each);
    }
  });

  it('compiles the application before it answers, and says each file the compile read', async () => {
    const app = await made();
    const { deferred, dependencies, error, result } = await loaded(app);

    expect(deferred).toBe(true);

    expect(error).toBeUndefined();
    expect(result).toBe(ENTRY);
    expect(existsSync(path.join(app.out, 'components/counter.root.tsx'))).toBe(true);
    expect(dependencies).toStrictEqual(
      expect.arrayContaining([
        path.join(app.src, COUNTER),
        path.join(app.src, 'hooks/use-title.ts'),
        app.tsconfig,
      ]),
    );
  });

  it('compiles again what a change of a source changes', async () => {
    const app = await made();
    await loaded(app);
    const source = path.join(app.src, COUNTER);
    await writeFile(
      source,
      (await readFile(source, 'utf8')).replace('<h2>{label}</h2>', '<h3>{label}</h3>'),
    );
    const { error, result } = await loaded(app);
    const written = await Promise.all(
      ['root', 'client', 'view'].map(async (kind) => {
        const file = path.join(app.out, `components/counter.${kind}.tsx`);
        return existsSync(file) ? readFile(file, 'utf8') : '';
      }),
    );

    expect(error).toBeUndefined();
    expect(result).toBe(ENTRY);
    expect(written.join('\n')).toContain('<h3>');
    expect(written.join('\n')).not.toContain('<h2>');
  });

  it('answers a refusal as its error, and says it read the file the repair changes', async () => {
    const app = await made();
    const middleware = path.join(app.appDir, 'middleware.ts');
    await writeFile(middleware, 'export default async function () {}\n');
    const refused = await loaded(app);

    // The module of the refusal's class is the loader's own, which Node loaded apart from Vitest's.
    expect(refused.error).toMatchObject({ name: 'CompileFailureError' });
    expect(String(refused.error)).toMatch(/app\/middleware\.ts:1:1: A route middleware/u);
    expect(refused.dependencies).toContain(middleware);
    expect(refused.result).toBeUndefined();

    await rm(middleware);
    const repaired = await loaded(app);

    expect(repaired.error).toBeUndefined();
    expect(repaired.result).toBe(ENTRY);
  });

  it('says no file outside the root Turbopack reads, which would fail the page', async () => {
    const app = await made();
    // Turbopack fails a loader that tells it of a path outside its root ("outside configured roots"):
    // of a root of the sources alone, the application's configuration is none of what it is told.
    const { dependencies, error } = await loaded(app, {
      devProjectDir: app.root,
      devRoot: app.src,
    });

    expect(error).toBeUndefined();
    expect(dependencies).toContain(path.join(app.src, COUNTER));
    expect(dependencies).not.toContain(app.tsconfig);
    expect(dependencies.every((file) => file.startsWith(`${app.src}${path.sep}`))).toBe(true);
  });

  it('says where a module the refusal found none of would be, which creating it repairs', async () => {
    const app = await made();
    // Turbopack needs the missing star export's possible paths so it can retry the compile.
    const hook = path.join(app.src, 'hooks/use-title.ts');
    const text = await readFile(hook, 'utf8');
    await writeFile(hook, `${text}\nexport * from './format';\n`);
    const refused = await loaded(app);

    expect(refused.error).toMatchObject({ name: 'CompileFailureError' });
    expect(refused.dependencies).toStrictEqual(
      expect.arrayContaining([
        path.join(app.src, 'hooks/format.ts'),
        path.join(app.src, 'hooks/format/index.ts'),
      ]),
    );

    await writeFile(path.join(app.src, 'hooks/format.ts'), 'export const format = 1;\n');
    const repaired = await loaded(app);

    expect(repaired.error).toBeUndefined();
  });

  it('answers at once, and compiles nothing, where it is told of no development', async () => {
    const app = await made();
    const { deferred, dependencies, result } = await loaded(app, {});

    expect(deferred).toBe(false);
    expect(result).toBe(ENTRY);
    expect(dependencies).toStrictEqual([]);
    expect(existsSync(app.out)).toBe(false);
  });
});
