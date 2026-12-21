import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Application, source } from './application.ts';

/** A single client of the actual workspace hook and helper, for tests that repeatedly build a project. */
export async function filterProject(): Promise<Application & { readonly client: string }> {
  const directory = fileURLToPath(new URL('../../', import.meta.url));
  const root = await mkdtemp(path.join(directory, '.reactive-state-compiler-'));
  const src = path.join(root, 'src');
  const appDir = path.join(src, 'app');
  const out = path.join(root, '.reactive');
  const tsconfig = path.join(root, 'tsconfig.json');
  await mkdir(appDir, { recursive: true });
  await writeFile(
    tsconfig,
    JSON.stringify({ compilerOptions: { jsx: 'react-jsx', paths: { '@/*': ['./src/*'] } } }),
  );
  const files = {
    'navigation.ts': "export type TodoFilter = 'all' | 'active' | 'done';",
    'domain/todo-filter.ts': await source('domain/todo-filter.ts'),
    'hooks/use-todo-filter.ts': await source('hooks/use-todo-filter.ts'),
    'components/filter.reactive.tsx': [
      "import { useTodoFilter } from '@/hooks/use-todo-filter';",
      'export default function Filter() {',
      "  const { filter, setFilter } = useTodoFilter('all');",
      "  return <button onClick={() => setFilter('done')}>{filter}</button>;",
      '}',
    ].join('\n'),
  };
  for (const [file, text] of Object.entries(files)) {
    const name = path.join(src, file);
    await mkdir(path.dirname(name), { recursive: true });
    await writeFile(name, text);
  }
  return {
    root,
    src,
    appDir,
    tsconfig,
    out,
    client: path.join(out, 'components/filter.client.tsx'),
  };
}
