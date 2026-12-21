// @vitest-environment jsdom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import type { ClientPartProps } from '../src/react/index.tsx';

describe('a compiled editor with an extracted native hook', () => {
  afterEach(cleanup);

  it('evaluates the authority and edits local state through an extracted hook', async ({
    task,
  }) => {
    const root = await mkdtemp(path.join(path.dirname(task.file.filepath), '.native-draft-'));
    onTestFinished(async () => rm(root, { force: true, recursive: true }));
    const srcDir = path.join(root, 'src');
    const outDir = path.join(root, 'out');
    await mkdir(srcDir);
    // A `tsconfig.json` of its own: of none, the compile would read the package's, whose `@/db` is
    // the test application's database, which this application has none of.
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    );
    const useDraft = path.join(srcDir, 'use-draft.ts');
    await writeFile(
      useDraft,
      "import { useState } from 'react'; export function useDraft(initial: string) { return useState(initial); }",
    );
    await writeFile(
      path.join(srcDir, 'editor.reactive.tsx'),
      [
        `import { useDraft } from ${JSON.stringify(useDraft)};`,
        'export default function Editor({initial}: {initial:string}) {',
        '  const [draft, setDraft] = useDraft(initial);',
        "  return <button onClick={() => setDraft(value => value + '!')}>{draft}</button>;",
        '}',
      ].join('\n'),
    );
    const compiled = compileApp({ srcDir, outDir, appDir: path.join(srcDir, 'app') });

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, outDir);
    const authority = (await import(path.join(outDir, 'editor.authority.mts'))) as {
      evaluate: (
        props: { initial: string },
        scope: { client: (part: ClientPartProps['part']) => ClientPartProps['part'] },
      ) => ClientPartProps['part'];
    };
    const initial = 'Original';
    const clientPart = authority.evaluate({ initial }, { client: (value) => value });

    expect(clientPart).toMatchObject({ props: { initial }, states: {} });

    const { default: Editor } = (await import(path.join(outDir, 'editor.client.tsx'))) as {
      default: ComponentType<ClientPartProps>;
    };
    render(<Editor part={clientPart} />);
    fireEvent.click(screen.getByRole('button', { name: 'Original' }));

    expect(screen.getByRole('button').textContent).toBe('Original!');
  });
});
