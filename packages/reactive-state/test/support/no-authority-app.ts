import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Application } from '../fixtures/application.ts';

/**
 * An application of the subset that reads no database, which a build that runs no authority
 * compiles (`--no-authority`): a counter whose state starts of what its server part awaits, with a
 * badge in a slot; a gate whose server part answers before its client part; and a title held by a
 * custom hook, which starts of what a module of the application's makes of a prop. Made in a
 * directory of its own inside this package — so that `@arkorlab/reactive-state` and React resolve
 * from it as they do from an application — with the `tsconfig.json` an application of it has.
 */

/** The application's sources, by their paths in `src`. */
export const NO_AUTHORITY_FILES: Readonly<Record<string, string>> = {
  'app/page.tsx': [
    "import Counter from '@/components/counter.reactive';",
    "import Gate from '@/components/gate.reactive';",
    "import Titled from '@/components/titled.reactive';",
    '',
    'export default function Page() {',
    '  return (',
    '    <main>',
    '      <Counter start={1} label="Clicks" />',
    '      <Gate open title="Opened" />',
    '      <Titled initial="Draft" />',
    '    </main>',
    '  );',
    '}',
    '',
  ].join('\n'),
  'components/badge.reactive.tsx': [
    'export default function Badge({ tone }: { tone: string }) {',
    '  return <span title={tone}>badge</span>;',
    '}',
    '',
  ].join('\n'),
  'components/counter.reactive.tsx': [
    "import { useState } from 'react';",
    "import Badge from '@/components/badge.reactive';",
    '',
    'export default async function Counter({ start, label }: { start: number; label: string }) {',
    '  const doubled = await Promise.resolve(start * 2);',
    '  const [count, setCount] = useState(doubled);',
    '  const [open, setOpen] = useState(false);',
    '  return (',
    '    <section>',
    '      <h2>{label}</h2>',
    '      <Badge tone="info" />',
    '      <button type="button" onClick={() => setCount((current) => current + 1)}>',
    '        Count {count}',
    '      </button>',
    "      <button type=\"button\" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'}</button>",
    '    </section>',
    '  );',
    '}',
    '',
  ].join('\n'),
  'components/gate.reactive.tsx': [
    "import { useState } from 'react';",
    '',
    'export default function Gate({ open, title }: { open: boolean; title: string }) {',
    '  if (!open) return <p>Closed</p>;',
    '  const [count, setCount] = useState(0);',
    '  return (',
    '    <button type="button" onClick={() => setCount(count + 1)}>',
    '      {title} {count}',
    '    </button>',
    '  );',
    '}',
    '',
  ].join('\n'),
  'components/titled.reactive.tsx': [
    "import { useTitle } from '@/hooks/use-title';",
    "import { formatTitle } from '@/lib/format';",
    '',
    'export default function Titled({ initial }: { initial: string }) {',
    '  const [title, setTitle] = useTitle(formatTitle(initial));',
    '  return (',
    '    <input aria-label="Title" value={title} onChange={(event) => setTitle(event.currentTarget.value)} />',
    '  );',
    '}',
    '',
  ].join('\n'),
  'hooks/use-title.ts': [
    "import { useState } from 'react';",
    '',
    'export function useTitle(initial: string) {',
    '  const [title, setTitle] = useState(initial);',
    '  return [title, setTitle] as const;',
    '}',
    '',
  ].join('\n'),
  'lib/format.ts': [
    'export function formatTitle(title: string): string {',
    '  return title.toUpperCase();',
    '}',
    '',
  ].join('\n'),
};

/**
 * A second star export from an unresolved file makes useTitle ambiguous until the watcher
 * sees that file created and can prove it has no export of the same name.
 */
export const WATCH_FILES = {
  ...NO_AUTHORITY_FILES,
  'hooks/native.ts': "export { useState as useTitle } from 'react';",
  'hooks/use-title.ts': "export * from './native';",
};

/**
 * The application, its sources `files` (paths in `src`), in a directory of its own in the package's
 * directory, `packageDir`: a suite in jsdom has no file URL of its own to find it by.
 */
export async function noAuthorityApp(
  packageDir: string,
  files: Readonly<Record<string, string>> = NO_AUTHORITY_FILES,
): Promise<Application> {
  const root = await mkdtemp(path.join(packageDir, '.reactive-state-no-authority-'));
  const src = path.join(root, 'src');
  const tsconfig = path.join(root, 'tsconfig.json');
  await writeFile(
    tsconfig,
    JSON.stringify(
      {
        compilerOptions: {
          allowImportingTsExtensions: true,
          jsx: 'react-jsx',
          lib: ['ES2024', 'ESNext.Disposable', 'DOM', 'DOM.Iterable'],
          paths: { '@/*': ['./src/*'] },
          types: ['node'],
        },
        extends: '../../../tsconfig.base.json',
        include: ['.reactive/**/*'],
      },
      null,
      2,
    ),
  );
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(src, file)), { recursive: true });
    await writeFile(path.join(src, file), text);
  }
  return { appDir: path.join(src, 'app'), out: path.join(root, '.reactive'), root, src, tsconfig };
}
