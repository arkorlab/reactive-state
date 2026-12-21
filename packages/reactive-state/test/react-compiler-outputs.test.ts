import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { type Application, removed } from './fixtures/application.ts';
import { NO_AUTHORITY_FILES, noAuthorityApp } from './support/no-authority-app.ts';

/**
 * What the compile writes for the browser, run through the React Compiler as an application's
 * bundler runs it on its client modules (`babel-plugin-react-compiler`, the version Next.js 16.5 and
 * `@vitejs/plugin-react` read): every client and copy of a custom hook the fixtures commit compiles,
 * each of its functions, of no error; and a component's directives decide it as the React Compiler
 * reads them — `'use memo'` compiles its client in annotation mode, `'use no memo'` none of it in any
 * mode. The compiler runs in a child process of its own (`support/react-compiler-outputs.mjs`), as
 * Babel declares no types.
 */

// A compile of its own, and a child process for each mode, which a loaded machine runs past 5 s.
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const PROBE = fileURLToPath(new URL('support/react-compiler-outputs.mjs', import.meta.url));
const HYDRATION = fileURLToPath(new URL('support/react-compiler-hydration.mjs', import.meta.url));

/** The fixtures whose compiled outputs are committed. */
const COMMITTED = [
  'next-project-todo',
  'next-reactive-d1',
  'next-reactive-drizzle',
  'next-reactive-state',
] as const;

/** What the probe answers of a file. */
interface Probed {
  readonly compiled: boolean;
  readonly events: readonly {
    readonly fnName?: string;
    readonly kind: string;
    readonly reason: string;
  }[];
  readonly file: string;
}

/** `files` run through the React Compiler in `mode`. */
function probed(mode: 'annotation' | 'infer', files: readonly string[]): Probed[] {
  const printed = execFileSync(process.execPath, [PROBE, mode, ...files], {
    cwd: PACKAGE,
    encoding: 'utf8',
    timeout: 120_000,
  });
  return JSON.parse(printed) as Probed[];
}

/** Each client and copy of a custom hook a fixture commits, by its absolute path. */
function browserOutputsOf(fixture: string): string[] {
  const out = path.join(FIXTURES, fixture, '.reactive');
  return readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((entry) => {
      const file = path.join(entry.parentPath, entry.name);
      return (
        entry.isFile() &&
        (entry.name.endsWith('.client.tsx') ||
          path.relative(out, file).split(path.sep).includes('hooks'))
      );
    })
    .map((entry) => path.join(entry.parentPath, entry.name));
}

describe('the outputs the browser runs, through the React Compiler', () => {
  it('compiles each client and hook copy the fixtures commit, of no error', () => {
    const files = COMMITTED.flatMap((fixture) => browserOutputsOf(fixture));
    const results = probed('infer', files);
    // A file the compiler logged anything of but a function compiled, or compiled nothing of.
    const failing = results.filter(({ compiled, events }) => {
      return (
        !compiled || events.length === 0 || events.some((event) => event.kind !== 'CompileSuccess')
      );
    });

    expect(files.length).toBeGreaterThan(15);
    expect(failing).toStrictEqual([]);
  });
});

describe('a component’s directives, through the React Compiler', () => {
  let app: Application;

  /** The client of the component `name` writes, by its absolute path. */
  function clientOf(name: string): string {
    return path.join(app.out, 'components', `${name}.client.tsx`);
  }

  beforeAll(async () => {
    app = await noAuthorityApp(PACKAGE, {
      ...NO_AUTHORITY_FILES,
      'components/counter.reactive.tsx': `'use memo';\n${NO_AUTHORITY_FILES['components/counter.reactive.tsx'] ?? ''}`,
      'components/titled.reactive.tsx': `'use no memo';\n${NO_AUTHORITY_FILES['components/titled.reactive.tsx'] ?? ''}`,
    });
    const compiled = compileApp({
      appDir: app.appDir,
      authority: false,
      outDir: app.out,
      srcDir: app.src,
    });
    if (compiled.refusals.length > 0) {
      throw new Error(compiled.refusals.map((each) => each.message).join('\n'));
    }
    writeOutputs(compiled.outputs, app.out);
  });

  afterAll(async () => {
    await removed(app);
  });

  it('compiles what gives `use memo` alone, in annotation mode', () => {
    const [counter, gate, titled] = probed('annotation', [
      clientOf('counter'),
      clientOf('gate'),
      clientOf('titled'),
    ]);

    expect(counter?.compiled).toBe(true);
    expect(counter?.events.map((event) => event.kind)).toStrictEqual(['CompileSuccess']);
    expect(gate?.compiled).toBe(false);
    expect(titled?.compiled).toBe(false);
  });

  it('hydrates the compiled clients without the authority state runtime', () => {
    const printed = execFileSync(process.execPath, [HYDRATION], {
      cwd: app.out,
      encoding: 'utf8',
      timeout: 120_000,
    });
    const { compiled, errors } = JSON.parse(printed) as {
      readonly compiled: readonly string[];
      readonly errors: readonly string[];
    };

    expect(compiled).toStrictEqual(
      expect.arrayContaining(['components/counter.client.tsx', 'components/gate.client.tsx']),
    );
    expect(compiled).not.toContain('src/react/state.ts');
    expect(errors).toStrictEqual([]);
  });

  it('compiles nothing of what gives `use no memo`, as it infers the rest', () => {
    const [counter, gate, titled, hook] = probed('infer', [
      clientOf('counter'),
      clientOf('gate'),
      clientOf('titled'),
      path.join(app.src, 'hooks/use-title.ts'),
    ]);

    expect(counter?.compiled).toBe(true);
    expect(gate?.compiled).toBe(true);
    // The compiler still reads the module's functions, and logs them, but writes none of it.
    expect(titled?.compiled).toBe(false);
    expect(hook?.compiled).toBe(true);
    expect(
      [counter, gate, titled, hook].flatMap(
        (each) => each?.events.filter((event) => event.kind !== 'CompileSuccess') ?? [],
      ),
    ).toStrictEqual([]);
  });
});
