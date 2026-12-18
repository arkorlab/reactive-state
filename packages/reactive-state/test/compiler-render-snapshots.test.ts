import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { compileApp, openTypeScript } from '../src/compiler/index.ts';
import { moduleResolutionsOf } from '../src/compiler/module-resolutions.ts';
import { removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

const PACKAGE = path.resolve(import.meta.dirname, '..');
const TITLE = 'export type Title = string | null;';
const CARD = `import { useState } from 'react';
import type { Title } from '@/title';
export default function Card({ title }: { title: Title }) {
  const [open, setOpen] = useState(false);
  if (!title) return null;
  return <button onClick={() => setOpen(!open)}>{open && title}</button>;
}`;

describe('render decisions under one TypeScript configuration', () => {
  it.for([true, false])(
    'shares one checker snapshot across components with authority %s',
    async (authority) => {
      const names = Array.from({ length: 8 }, (_, index) => `card${String(index)}.reactive.tsx`);
      const app = await noAuthorityApp(PACKAGE, {
        'title.ts': TITLE,
        ...Object.fromEntries(names.map((name) => [name, CARD])),
      });
      try {
        using api = openTypeScript(app.root);
        const snapshots = vi.fn(api.createSnapshot);
        Object.defineProperty(api, 'createSnapshot', { value: snapshots });
        const result = compileApp({
          api,
          authority,
          srcDir: app.src,
          appDir: app.appDir,
          outDir: app.out,
        });

        expect(result.refusals).toStrictEqual([]);
        expect(result.reads.get(path.join(app.src, 'title.ts'))).toBe(TITLE);

        const imports = moduleResolutionsOf(result.reads).filter(
          ({ specifier }) => specifier === '@/title',
        );

        expect(new Set(imports.map(({ importer }) => path.basename(importer)))).toStrictEqual(
          new Set(names),
        );
        expect(snapshots).toHaveBeenCalledTimes(1);
      } finally {
        await removed(app);
      }
    },
  );
});
