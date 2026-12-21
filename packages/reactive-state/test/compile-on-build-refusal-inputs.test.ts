import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { CompileFailureError } from '../src/next/compile-failure.ts';
import { compileProject, DIGEST_FILE } from '../src/next/compile-on-build.ts';

/**
 * What a refused compile throws: where `reactive dev` asks, a `CompileFailureError` of the paths the
 * attempt read, which it follows for the edit that repairs the refusal; where nothing asks — a
 * build, `withReactiveState`, the start of `reactive dev` — a plain `Error`, whose name Next.js
 * prints.
 */

/** The greeting beside a custom hook: a module the compile refuses a server part's read of. */
const HOOKED_GREETING = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  '',
  'export function useCount(initial: number) {',
  '  return useReactiveState(initial);',
  '}',
  '',
  "export const GREETING = 'Hello';",
  '',
].join('\n');
/** The component, its greeting read through an alias from a module out of the application. */
const GREETED = [
  "import { GREETING } from '@shared/greeting';",
  '',
  'export default function Hello({ name }: { readonly name: string }) {',
  '  return <p>{GREETING}, {name}</p>;',
  '}',
  '',
].join('\n');
/** What the refusal says of the module out of the application. */
const REFUSAL = "`GREETING` is a custom hook's module's";
/** What a refusal's message opens with, before the components' directory. */
const PREFIX = '@arkorlab/reactive-state refused to compile the components under';

const workspaces: string[] = [];

/** `text` at `file`, its folders made. */
function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * A workspace of an application, `project`, whose component reads the greeting of a folder beside
 * it, `shared`; by its real path, as the compiler reports real paths, and a platform's temporary
 * directory may be reached through a link (`/var` on macOS).
 */
function workspace(): { readonly project: string; readonly greeting: string } {
  const made = mkdtempSync(path.join(tmpdir(), 'reactive-state-refusal-'));
  const root = realpathSync(made);
  workspaces.push(root);
  const project = path.join(root, 'project');
  const greeting = path.join(root, 'shared/greeting.ts');
  write(
    path.join(project, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        jsx: 'react-jsx',
        paths: { '@/*': ['./src/*'], '@shared/*': ['../shared/*'] },
      },
    }),
  );
  write(
    path.join(project, 'src/app/page.tsx'),
    'export default function Page() { return null; }\n',
  );
  write(path.join(project, 'src/components/hello.reactive.tsx'), GREETED);
  write(greeting, HOOKED_GREETING);
  return { greeting, project };
}

/** What `compiling` was rejected with. */
async function refusalOf(compiling: Promise<unknown>): Promise<unknown> {
  try {
    await compiling;
  } catch (error) {
    return error;
  }
  throw new Error('The compile was not refused.');
}

describe('a refused compile', () => {
  afterEach(() => {
    for (const root of workspaces.splice(0)) {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('carries the paths it read, a module out of the application among them, where it is asked', async () => {
    const { greeting, project } = workspace();

    const refused = await refusalOf(
      compileProject({ projectDir: project }, { projectDir: project, refusalInputs: true }),
    );

    expect(refused).toBeInstanceOf(CompileFailureError);
    expect(refused).toHaveProperty('name', 'CompileFailureError');
    expect((refused as CompileFailureError).inputs.reads).toContain(greeting);
    expect((refused as CompileFailureError).message).toContain(REFUSAL);
    expect(existsSync(path.join(project, '.reactive', DIGEST_FILE))).toBe(false);
  });

  it.each([
    {
      by: 'a build’s call',
      compile: async (projectDir: string) =>
        compileProject({ projectDir }, { projectDir, tsconfigPath: undefined }),
    },
    {
      by: 'a call of the options alone',
      compile: async (projectDir: string) => compileProject({ projectDir }),
    },
  ])('throws a plain `Error`, of the same message, where $by asks nothing', async ({ compile }) => {
    const { project } = workspace();
    const asked = await refusalOf(
      compileProject({ projectDir: project }, { projectDir: project, refusalInputs: true }),
    );

    const refused = await refusalOf(compile(project));
    const { message } = refused as Error;

    expect(Object.getPrototypeOf(refused)).toBe(Error.prototype);
    expect(refused).toHaveProperty('name', 'Error');
    expect(message).toBe((asked as Error).message);
    expect(message.startsWith(`${PREFIX} ${path.join(project, 'src')}:\n`)).toBe(true);
    expect(message).toContain(REFUSAL);
  });
});
