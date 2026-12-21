import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readDigest } from '../src/next/compile-digest-record.ts';
import { compileProject, DIGEST_FILE } from '../src/next/compile-on-build.ts';
import { application, output, source } from './fixtures/application.ts';
import { filterProject } from './fixtures/projected-hook.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const PROJECTED = 'hooks/use-todo-filter.projected.ts';

describe('standalone hook projection under a browser transform', () => {
  const { apps, compile } = compilerApplications();

  it('rechecks a cached projection when an ordinary module starts or stops consuming the hook', async () => {
    const app = await filterProject();
    apps.push(app);
    const ordinary = path.join(app.src, 'extra.ts');
    const neutral = 'export const active = true;';
    const consumer = [
      "import { useTodoFilter } from '@/hooks/use-todo-filter';",
      "export function useFilterLabel() { return useTodoFilter('all').effectiveFilter; }",
    ].join('\n');
    await writeFile(ordinary, neutral);

    expect(compile(app).reads.has(ordinary)).toBe(false);

    async function build() {
      const { compiled } = await compileProject({ projectDir: app.root, share: false });
      const client = await readFile(app.client, 'utf8');
      return { compiled, projected: client.includes("from '../hooks/use-todo-filter.projected'") };
    }
    function inspectedDigest() {
      return readDigest(path.join(app.out, DIGEST_FILE))?.reads['src/extra.ts'];
    }

    await expect(build()).resolves.toStrictEqual({ compiled: true, projected: true });
    expect(inspectedDigest()).toBe(createHash('sha256').update(neutral).digest('hex'));
    await expect(build()).resolves.toStrictEqual({ compiled: false, projected: true });

    await writeFile(ordinary, consumer);

    await expect(build()).resolves.toStrictEqual({ compiled: true, projected: false });
    expect(inspectedDigest()).toBe(createHash('sha256').update(consumer).digest('hex'));
    await expect(build()).resolves.toStrictEqual({ compiled: false, projected: false });

    await writeFile(ordinary, neutral);

    await expect(build()).resolves.toStrictEqual({ compiled: true, projected: true });
  });

  it('keeps a call imported from a package name that Next always rewrites', async () => {
    const hook = 'hooks/use-todo-filter.ts';
    const app = await application({
      [hook]: (await source(hook)).replace('@/domain/todo-filter', 'lodash'),
    });
    apps.push(app);
    const config = await readFile(app.tsconfig, 'utf8');
    await writeFile(
      app.tsconfig,
      config.replace('"@/*": [', '"lodash": ["./src/domain/todo-filter"], "@/*": ['),
    );
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(compiled.outputs.has(path.join(app.out, PROJECTED))).toBe(false);
    expect(output(compiled, app, hook)).toContain("import { normalizeFilter } from 'lodash'");
  });

  it.each([
    ['next.config.mjs', "throw new Error('standalone compilation must not evaluate next.config')"],
    ['.babelrc', '{"plugins":["module-resolver"]}'],
  ])('keeps the full hook when %s can change the browser import', async (name, config) => {
    const app = await application();
    apps.push(app);

    expect(compile(app).outputs.has(path.join(app.out, PROJECTED))).toBe(true);

    await writeFile(path.join(app.root, name), config);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(compiled.outputs.has(path.join(app.out, PROJECTED))).toBe(false);
    expect(output(compiled, app, 'components/project-workspace.client.tsx')).toContain(
      "from '../hooks/use-todo-filter'",
    );
  });
});
