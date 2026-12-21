import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, runnerImport, type UserConfig } from 'vite';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

/**
 * Vite's plugin of a build that runs no authority (`./vite`), loaded as a framework of Vite loads
 * its configuration in Vite's module runner — Waku's `runnerImport`, Vite's `--configLoader
 * runner` — which runs this package's modules itself, as their TypeScript is no file it leaves to
 * Node, and closes once the configuration is read: the build compiles all the same.
 */

// A compile and a build of their own in each test, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

/** An entry of the application's server, of its counter. */
const ENTRY = "export { default as Counter } from './src/components/counter.reactive';\n";

/** A configuration of the plugin, of no App Router, and of the server's build of `ENTRY`. */
const CONFIG = [
  "import { reactiveState } from '@arkorlab/reactive-state/vite';",
  '',
  'export default {',
  '  build: {',
  String.raw`    rolldownOptions: { external: [/^react/u, /^@arkorlab\//u] },`,
  "    ssr: 'entry.ts',",
  '  },',
  "  logLevel: 'silent',",
  '  plugins: [reactiveState({ app: false })],',
  '};',
  '',
].join('\n');

/** The server's bundle `app` built into `dist`. */
async function bundleOf(app: Application): Promise<string> {
  const output = path.join(app.root, 'dist');
  const file = (await readdir(output)).find((each) => /\.m?js$/u.test(each));
  return readFile(path.join(output, file ?? 'entry.js'), 'utf8');
}

describe("the Vite plugin of a configuration Vite's module runner loads", () => {
  const apps: Application[] = [];

  /** An application of `ENTRY` and of `CONFIG`, and its configuration's file. */
  async function made(): Promise<[Application, string]> {
    const app = await noAuthorityApp(PACKAGE);
    apps.push(app);
    await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
    const config = path.join(app.root, 'vite.config.ts');
    await writeFile(config, CONFIG);
    return [app, config];
  }

  afterAll(async () => {
    for (const each of apps.splice(0)) {
      await removed(each);
    }
  });

  it("compiles and builds of a configuration `runnerImport` read, as Waku's", async () => {
    const [app, config] = await made();
    const { module } = await runnerImport<{ default: UserConfig }>(config);
    await build({ ...module.default, configFile: false, root: app.root });

    await expect(bundleOf(app)).resolves.toContain('"components/counter"');
  });

  it('compiles and builds of `configLoader: runner`', async () => {
    const [app, config] = await made();
    await build({ configFile: config, configLoader: 'runner', root: app.root });

    await expect(bundleOf(app)).resolves.toContain('"components/counter"');
  });
});
