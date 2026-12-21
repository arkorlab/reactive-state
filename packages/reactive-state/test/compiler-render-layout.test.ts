import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { compileApp } from '../src/compiler/index.ts';
import { boundaryCandidates, genericVerdict } from '../src/compiler/plan-boundary.ts';
import { output, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

const PACKAGE = path.resolve(import.meta.dirname, '..');

function component(body: string) {
  return [
    "import { useState } from 'react';",
    'export default function Card() {',
    'const [open, setOpen] = useState(false);',
    body,
    '}',
  ].join('\n');
}

function withProp(other: string) {
  return component(
    [
      'if (open) return <p>{title}<button onClick={() => setOpen(false)}>A</button></p>;',
      'return <p>{title}<button onClick={() => setOpen(true)}>TEXT</button></p>;'.replace(
        'TEXT',
        () => other,
      ),
    ].join('\n'),
  ).replace('Card()', 'Card({title}: {title: string})');
}

function panel(label: string) {
  return [
    `<div><button onClick={() => setOpen(!open)}>${label}</button>`,
    '<button onClick={() => { flip(); setCount(count + 1); }}>Count {count}</button></div>',
  ].join('');
}

function guardedCounter(guard: string) {
  const card = component(
    [
      'const [count, setCount] = useState(0);',
      `${guard} return ${panel('Hide')};`,
      `return ${panel('Show')};`,
    ].join('\n'),
  );
  return `import { mode, flip } from '@/live';\n${card}`;
}

describe('planning the positions shared by render exits', () => {
  it.for([true, false])(
    'rechecks a live guard on a counter update with authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        'live.ts':
          'export let mode = false; export function flip() { mode = !mode; } export const read = () => mode;',
        'direct.reactive.tsx': guardedCounter('if (mode)'),
        'alias.reactive.tsx': guardedCounter('const flag = mode; const show = !flag; if (show)'),
        'fallback.reactive.tsx': guardedCounter(
          'const [flag = mode] = useState<boolean>(); if (flag)',
        ),
        'effect.reactive.tsx': [
          "import { read } from '@/live';",
          guardedCounter('const [flag = read()] = useState<boolean>(); if (flag)'),
        ].join('\n'),
        'state.reactive.tsx': guardedCounter('const flag = open; if (flag)'),
      });
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals).toStrictEqual([]);

        for (const id of ['direct', 'alias', 'fallback', 'effect']) {
          const client = output(result, app, `${id}.client.tsx`);

          expect(client).not.toContain('<div>');
          expect(client.match(/\bfunction\b/gu)).toHaveLength(1);
          expect(client).toContain('flip(); setCount(count + 1);');
        }

        expect(output(result, app, 'state.client.tsx')).toContain('function ClientRegion');
      } finally {
        await removed(app);
      }
    },
  );

  it.for([true, false])(
    'keeps common text and prints each selected run under one guard, authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        'card.reactive.tsx': component(
          [
            'if (open) { const label = "A"; return <div>X<button onClick={() => setOpen(false)}>{label}</button></div>; }',
            'else { const label = "B"; return <div>X<button onClick={() => setOpen(true)}>{label}</button></div>; }',
          ].join('\n'),
        ),
      });
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals).toStrictEqual([]);

        const client = output(result, app, 'card.client.tsx');

        expect(client).not.toContain('<div>');
        expect(client.match(/if \(open\)/gu)).toHaveLength(1);
        expect(client).toContain('const label = "A"; return <button');
        expect(client).toContain('const label = "B"; return <button');
        expect(output(result, app, authority ? 'card.view.tsx' : 'card.root.tsx')).toContain(
          '<div>X',
        );
      } finally {
        await removed(app);
      }
    },
  );

  it('counts an identical prop position once, retaining uses that occur only at another exit', async () => {
    const app = await noAuthorityApp(PACKAGE, {
      'card.reactive.tsx': withProp('B'),
      'again.reactive.tsx': withProp('{title}'),
    });
    try {
      const result = compileApp({ srcDir: app.src, outDir: app.out, appDir: app.appDir });

      expect(result.refusals).toStrictEqual([]);
      expect(output(result, app, 'card.client.tsx')).not.toContain('title');
      expect(output(result, app, 'card.view.tsx')).toContain('title');
      expect(output(result, app, 'again.client.tsx')).toContain('{title}</button>');
    } finally {
      await removed(app);
    }
  });

  it('draws the same cuts through a join and across multiple exits, without charging both arms to one render', async () => {
    const app = await noAuthorityApp(PACKAGE, {
      'card.reactive.tsx': component(
        [
          'if (open) { const seen = open; }',
          'if (open) return <div><section><button onClick={() => setOpen(false)}>A</button></section><b>C</b></div>;',
          'return <div><section><button onClick={() => setOpen(true)}>B</button></section><b>C</b></div>;',
        ].join('\n'),
      ),
    });
    let kinds: string[] = [];
    choosePlansWith(({ input, build }, today) => {
      const cuts = boundaryCandidates(input, build).filter(
        (each) => each.plan.view !== undefined && each.violations.length === 0,
      );
      kinds = cuts.map((each) => each.kind);

      expect(cuts.find((each) => each.kind === 'finest')?.measures).toMatchObject({
        renders: [1],
        extent: [1],
        jsx: 2,
        text: 2,
      });

      return genericVerdict(input, build, today)?.plan ?? today;
    });
    try {
      compileApp({ srcDir: app.src, outDir: app.out, appDir: app.appDir });

      expect(kinds).toStrictEqual(expect.arrayContaining(['finest', 'merged', 'lifted']));
    } finally {
      choosePlansWith(undefined);
      await removed(app);
    }
  });
});
