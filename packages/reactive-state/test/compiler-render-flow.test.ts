import path from 'node:path';

import { rolldown } from 'rolldown';
import { describe, expect, it } from 'vitest';

import { choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { compileApp, openTypeScript, writeOutputs } from '../src/compiler/index.ts';
import {
  dominates,
  noWorseMeasures,
  type PlanMeasures,
} from '../src/compiler/plan-boundary-measures.ts';
import { genericVerdict } from '../src/compiler/plan-boundary.ts';
import { output, removed, typeCheck } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

const PACKAGE = path.resolve(import.meta.dirname, '..');
const CARD = 'card.reactive.tsx';
const STATE = 'const [open, setOpen] = useState(false);';

function card(body: string): string {
  return [
    "import React, { useState, useEffect, useId } from 'react';",
    ...(body.includes('useReactiveState')
      ? ["import { useReactiveState } from '@arkorlab/reactive-state';"]
      : []),
    'export default function Card({ text }: { text: string | null }) {',
    body,
    '}',
  ].join('\n');
}

function pairPanel(test: string): string {
  return [
    "import { usePair } from '@/hooks/use-pair';",
    'export default function Panel({ a, b }: { a: string; b: string }) {',
    '  const values = usePair(a, b);',
    '  const [, ...tail] = values;',
    '  const copy = tail;',
    `  if (!(${test})) return null;`,
    '  return <p>Available</p>;',
    '}',
  ].join('\n');
}

function projectedPanel(declarations: string): string {
  return [
    "import { useLabels } from '@/hooks/use-labels';",
    'export default function Panel({ compact, initial }: { compact: boolean; initial: string }) {',
    '  const labels = useLabels(initial);',
    declarations,
    '  if (compact) return <i>{title}</i>;',
    '  return <b>{title}</b>;',
    '}',
  ].join('\n');
}

function labelPanel(test: string, declarations = ''): string {
  return [
    "import { useLabels } from '@/hooks/use-labels';",
    "import { useState } from 'react';",
    'export default function Panel({ first, second }: { first: string; second: string }) {',
    STATE,
    '  const labels = useLabels(first, second);',
    declarations,
    `  if (!(${test})) return null;`,
    '  return <p>Available</p>;',
    '}',
  ].join('\n');
}

function detailPanel(body: string): string {
  return [
    "import { useState } from 'react';",
    'export default function Card({allowed, detail}: {allowed: boolean; detail: string}) {',
    STATE,
    body,
    '}',
  ].join('\n');
}

function host(first: string, last: string) {
  return [
    "import { useState } from 'react';",
    'export default function Card() {',
    STATE,
    `if (open) return <${first}><b>Shown</b></div>;`,
    `return <${last}><button onClick={() => setOpen(true)}>Click</button></div>;`,
    '}',
  ].join('\n');
}

describe('the client render flow', () => {
  it('checks the scalar React seed independently of later browser edits', async () => {
    const app = await noAuthorityApp(PACKAGE, {
      [CARD]: [
        "import { useState } from 'react';",
        'export default async function Card() {',
        '  const row = await Promise.resolve({ title: "Draft" });',
        '  const [draft, setDraft] = useState<string | { title: string }>(row.title);',
        '  if (!draft) return null;',
        '  if (typeof draft !== "string") return <b>{draft.title}</b>;',
        '  return <button onClick={() => setDraft({ title: draft })}>{draft}</button>;',
        '}',
      ].join('\n'),
    });
    try {
      const result = compileApp({
        authority: false,
        srcDir: app.src,
        outDir: app.out,
        appDir: app.appDir,
      });

      expect(result.refusals).toStrictEqual([]);
      expect(output(result, app, 'card.root.tsx')).toContain('The initial value of useState');
      expect(output(result, app, 'card.client.tsx')).toContain('setDraft({ title: draft })');

      writeOutputs(result.outputs, app.out);

      expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
    } finally {
      await removed(app);
    }
  });

  it.for([true, false])(
    'allows a local setter on one path of a server-seeded state with authority %s',
    async (authority) => {
      const body = [
        'if (!open) return <button onClick={() => setOpen(true)}>Open</button>;',
        'return <b>Shown</b>;',
      ].join('\n');
      const panel = (hook: string, from: string) => {
        return [
          `import { ${hook} } from '${from}';`,
          'export default function Panel({ initial }: { initial: boolean }) {',
          `const [open, setOpen] = ${hook}(initial);`,
          body,
          '}',
        ].join('\n');
      };
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: authority
          ? panel('useReactiveState', '@arkorlab/reactive-state')
          : panel('useState', 'react'),
        'custom.reactive.tsx': panel('useOpen', '@/hooks/use-open'),
        'hooks/use-open.ts': [
          authority
            ? "import { useReactiveState } from '@arkorlab/reactive-state';"
            : "import { useState } from 'react';",
          'export function useOpen(initial: boolean) {',
          authority
            ? 'const [value, setValue] = useReactiveState(initial);'
            : 'const [value, setValue] = useState(initial);',
          'return [value, setValue] as const;',
          '}',
        ].join('\n'),
        ...(!authority && {
          'native.reactive.tsx': [
            "import { useState } from 'react';",
            'export default async function Panel() {',
            'const seed = await Promise.resolve({ open: false });',
            'const [open, setOpen] = useState(seed.open);',
            body,
            '}',
          ].join('\n'),
        }),
      });
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals).toStrictEqual([]);

        const names = authority ? ['card', 'custom'] : ['card', 'custom', 'native'];
        for (const name of names) {
          expect(output(result, app, `${name}.client.tsx`)).toContain('setOpen(true)');
        }
      } finally {
        await removed(app);
      }
    },
  );

  describe('authority hook projections', () => {
    it('counts the input of a hook once across its results', async () => {
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: [
          "import { useTitle } from '@/hooks/use-title';",
          'export default function Card({ seed }: { seed: string }) {',
          '  const { title, trimmed } = useTitle(seed);',
          '  if (!title || !trimmed) return null;',
          '  return <b>{title}</b>;',
          '}',
        ].join('\n'),
        'other.reactive.tsx': [
          "import { useTitle } from '@/hooks/use-title';",
          'export default function Other({ seed }: { seed: string }) {',
          '  const { title } = useTitle(seed);',
          '  const { trimmed } = useTitle(seed);',
          '  if (!title || !trimmed) return null;',
          '  return <b>{title}</b>;',
          '}',
        ].join('\n'),
        'hooks/use-title.ts': [
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export function useTitle(seed: string) {',
          '  const [title] = useReactiveState(seed);',
          '  const trimmed = title.trim();',
          '  return { title, trimmed };',
          '}',
        ].join('\n'),
      });
      try {
        const result = compileApp({
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals.map((error) => error.fileName)).toStrictEqual([
          'other.reactive.tsx',
        ]);
        expect(result.refusals[0]?.message).toContain('before the first client hook');
      } finally {
        await removed(app);
      }
    });

    it('carries use-site keys through each binding in a hook projection', async () => {
      const app = await noAuthorityApp(PACKAGE, {
        'hooks/use-pair.ts': [
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export function usePair(first: string, second: string) {',
          '  const [a] = useReactiveState(first);',
          '  const [b] = useReactiveState(second);',
          '  return [Boolean(a), Boolean(b)] as const;',
          '}',
        ].join('\n'),
        [CARD]: pairPanel('values[1] && tail[0]'),
        'copy.reactive.tsx': pairPanel('values[1] && copy[0]'),
        'both.reactive.tsx': pairPanel('values[0] && tail[0]'),
        'other.reactive.tsx': pairPanel('values[0] && copy[0]'),
        'display.reactive.tsx': pairPanel('values[0]').replace(
          '<p>Available</p>',
          '<p>{String(copy[0])}</p>',
        ),
      });
      try {
        const result = compileApp({
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(new Set(result.refusals.map((error) => error.fileName))).toStrictEqual(
          new Set(['both.reactive.tsx', 'display.reactive.tsx', 'other.reactive.tsx']),
        );

        for (const refusal of result.refusals)
          expect(refusal.message).toContain('before the first client hook');
      } finally {
        await removed(app);
      }
    });

    it('follows static selections through hook aliases and patterns', async () => {
      const app = await noAuthorityApp(PACKAGE, {
        'hooks/use-labels.ts': [
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export function useLabels(initial: string) {',
          '  const [value] = useReactiveState(initial);',
          '  return { title: value.trim(), placeholder: () => "Hidden" };',
          '}',
        ].join('\n'),
        [CARD]: projectedPanel('const { title } = labels;'),
        'alias.reactive.tsx': projectedPanel(
          'const copy = labels; const { title: heading } = copy; const title = heading;',
        ),
        'member.reactive.tsx': projectedPanel('const copy = labels; const title = copy.title;'),
        'hidden.reactive.tsx': projectedPanel('const { title, placeholder } = labels;').replace(
          '<i>{title}</i>',
          '<i>{placeholder()}</i>',
        ),
      });
      try {
        const result = compileApp({
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals.map((error) => error.fileName)).toStrictEqual([
          'hidden.reactive.tsx',
        ]);
        expect(result.refusals[0]?.message).toContain('before the first client hook');
      } finally {
        await removed(app);
      }
    });

    it('distinguishes possible hook inputs from inputs shared by both paths', async () => {
      const app = await noAuthorityApp(PACKAGE, {
        'hooks/use-labels.ts': [
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export function useLabels(initial: string) {',
          '  const [title] = useReactiveState(initial);',
          '  return { title: title.trim(), placeholder: () => "Hidden" };',
          '}',
        ].join('\n'),
        [CARD]: [
          "import { useLabels } from '@/hooks/use-labels';",
          'export default function Card({ allowed, initial }: { allowed: boolean; initial: string }) {',
          '  const labels = useLabels(initial);',
          '  if (!allowed) return <i>{labels.placeholder()}</i>;',
          '  return <b>{labels.title}</b>;',
          '}',
        ].join('\n'),
        'hooks/use-text.ts': [
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export function useText(initial: string) {',
          '  const [title] = useReactiveState(initial);',
          '  return title.trim();',
          '}',
        ].join('\n'),
        'scalar.reactive.tsx': [
          "import { useText } from '@/hooks/use-text';",
          'export default function Card({ compact, initial }: { compact: boolean; initial: string }) {',
          '  const title = useText(initial);',
          '  if (compact) return <i>{title}</i>;',
          '  return <b>{title}</b>;',
          '}',
        ].join('\n'),
        'nested.reactive.tsx': detailPanel(
          'if (allowed) return <b>{detail}</b>; if (!open) return null; return <i>{detail}</i>;',
        ),
        'common.reactive.tsx': detailPanel(
          'if (allowed) return <b>{detail}</b>; if (!open) return <span>{detail}</span>; return <i>{detail}</i>;',
        ),
      });
      try {
        const result = compileApp({
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(new Set(result.refusals.map((error) => error.fileName))).toStrictEqual(
          new Set([CARD, 'nested.reactive.tsx']),
        );
      } finally {
        await removed(app);
      }
    });

    it('tracks a whole hook result at each use', async () => {
      const app = await noAuthorityApp(PACKAGE, {
        'hooks/use-labels.ts': [
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export function useLabels(first: string, second: string) {',
          '  const [title] = useReactiveState(first);',
          '  const [subtitle] = useReactiveState(second);',
          '  return {',
          '    title: title.trim(), hasTitle: Boolean(title), hasSubtitle: Boolean(subtitle),',
          '    check: function () { return this.hasTitle && this.hasSubtitle; },',
          '    tag: function (_parts: TemplateStringsArray) { return this.hasTitle && this.hasSubtitle; },',
          '  };',
          '}',
        ].join('\n'),
        [CARD]: labelPanel('labels.hasTitle'),
        'direct.reactive.tsx': labelPanel('labels.title.trim()'),
        'bound.reactive.tsx': labelPanel('title.trim()', 'const { title } = labels;'),
        'alias.reactive.tsx': labelPanel('text.trim()', 'const { title: text } = labels;'),
        'mixed.reactive.tsx': labelPanel(
          'text.trim() && labels.hasSubtitle',
          'const { title: text } = labels;',
        ),
        'wrapped.reactive.tsx': labelPanel("(labels!)['hasTitle']"),
        'guard.reactive.tsx': labelPanel('labels.hasTitle').replace(
          '<p>Available</p>',
          '<p>{String(labels.hasSubtitle)}</p>',
        ),
        'argument.reactive.tsx': labelPanel('Boolean(labels.hasTitle)'),
        'method.reactive.tsx': labelPanel('(labels.check!)()'),
        'tag.reactive.tsx': labelPanel('labels.tag`ok`'),
        'both.reactive.tsx': labelPanel('labels.hasTitle && labels.hasSubtitle'),
        'dynamic.reactive.tsx': labelPanel('labels[open ? "hasTitle" : "hasSubtitle"]'),
        'full.reactive.tsx': labelPanel('Object.values(labels).some(Boolean)'),
      });
      try {
        const result = compileApp({
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(new Set(result.refusals.map((error) => error.fileName))).toStrictEqual(
          new Set([
            'both.reactive.tsx',
            'dynamic.reactive.tsx',
            'full.reactive.tsx',
            'guard.reactive.tsx',
            'method.reactive.tsx',
            'mixed.reactive.tsx',
            'tag.reactive.tsx',
          ]),
        );

        for (const refusal of result.refusals)
          expect(refusal.message).toContain('before the first client hook');
      } finally {
        await removed(app);
      }
    });
  });

  it.for([true, false])(
    'distinguishes a single delivered value from a container, authority %s',
    async (authority) => {
      const panel = (body: string, setup = STATE) => {
        return [
          "import { useState } from 'react';",
          ...(authority
            ? [
                "import { useReactiveState } from '@arkorlab/reactive-state';",
                "import { useInfo } from '@/hooks/use-info';",
              ]
            : []),
          "import type { Info } from '@/info';",
          'export default function Card({ data, show }: { data: Info; show: boolean }) {',
          setup,
          body,
          '}',
        ].join('\n');
      };
      const show = 'if (!data.allowed) return null; return <b>{data.secret}</b>;';
      const app = await noAuthorityApp(PACKAGE, {
        'info.ts': 'export type Info = { allowed: boolean; secret: string; label: string };',
        'hooks/use-info.ts': [
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          "import type { Info } from '@/info';",
          'export function useInfo(seed: Info) {',
          '  const [value] = useReactiveState(seed);',
          '  return { visible: value.allowed, title: value.secret };',
          '}',
        ].join('\n'),
        [CARD]: panel(show),
        'alias.reactive.tsx': panel(
          'const { allowed, secret } = data; if (!allowed) return null; return <b>{secret}</b>;',
        ),
        'decision.reactive.tsx': panel(
          'if (data.allowed && data.secret) return <b>Available</b>; return null;',
        ),
        ...(authority && {
          'state.reactive.tsx': panel(
            'if (!value.allowed) return null; return <b>{value.secret}</b>;',
            'const [value] = useReactiveState(data);',
          ),
          'hook.reactive.tsx': panel(
            'if (!visible) return null; return <b>{title}</b>;',
            'const { visible, title } = useInfo(data);',
          ),
        }),
        'separate.reactive.tsx': panel(
          'if (show) return <b>{data.secret}</b>; return <i>{data.label}</i>;',
        ),
        'before-join.reactive.tsx': panel(
          'if (show) { const extra = data.secret; } return <b>{data.label}</b>;',
        ),
        'server.reactive.tsx': panel(
          'return <b>{data.secret}</b>;',
          `if (!data.allowed) return null;\n${STATE}`,
        ),
        'local.reactive.tsx': panel('if (!open) return null; return <b>{data.label}</b>;'),
        'join.reactive.tsx': panel('if (show) { const x = open; } return <b>{data.label}</b>;'),
      });
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(new Set(result.refusals.map((error) => error.fileName))).toStrictEqual(
          new Set([
            'alias.reactive.tsx',
            'before-join.reactive.tsx',
            CARD,
            'decision.reactive.tsx',
            'separate.reactive.tsx',
            ...(authority ? ['hook.reactive.tsx', 'state.reactive.tsx'] : []),
          ]),
        );

        for (const refusal of result.refusals)
          expect(refusal.message).toContain('before the first client hook');
      } finally {
        await removed(app);
      }
    },
  );

  it.for([true, false])(
    'refuses a prop decision that conceals another input, authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: detailPanel(
          'const visible = allowed && open; if (visible) return <strong>{detail}</strong>; return null;',
        ),
        'combined.reactive.tsx': detailPanel(
          'if (!allowed || !detail) return null; return <b>{detail}</b>;',
        ),
        'alias.reactive.tsx': detailPanel(
          'const show = detail && allowed; if (show) return <b>{detail}</b>; return null;',
        ),
        'common.reactive.tsx': detailPanel(
          'if (allowed) return <b>{detail}</b>; return <i>{detail}</i>;',
        ),
        'decision.reactive.tsx': detailPanel(
          'if (allowed && detail) return <p>Available</p>; return null;',
        ),
        'decision-alias.reactive.tsx': detailPanel(
          'const hasDetail = Boolean(detail); if (allowed && hasDetail) return <p>Available</p>; return null;',
        ),
      });
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(new Set(result.refusals.map((error) => error.fileName))).toStrictEqual(
          new Set([
            'alias.reactive.tsx',
            CARD,
            'combined.reactive.tsx',
            'decision-alias.reactive.tsx',
            'decision.reactive.tsx',
          ]),
        );

        for (const refusal of result.refusals)
          expect(refusal.message).toContain('before the first client hook');
      } finally {
        await removed(app);
      }
    },
  );

  it.for([true, false])(
    'retains guards, lexical declarations and all exits with authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: card(
          [
            STATE,
            'useEffect(() => {}, [open]);',
            'if (!open) return <button onClick={() => setOpen(true)}>Open</button>;',
            'if (text === null) return null;',
            '// Only on this path.',
            'const size = text.length;',
            'if (size) { const label = String(size); return <b>{label}</b>; }',
            'else { return <i>Empty</i>; }',
          ].join('\n'),
        ),
        'other.reactive.tsx': card(
          [
            authority ? 'const [n, setN] = useReactiveState(0);' : 'const [n, setN] = useState(0);',
            'if (n) { if (text) return <b>{text}</b>; }',
            'return <button onClick={() => setN(n + 1)}>{n}</button>;',
          ].join('\n'),
        ),
        'direct.reactive.tsx': card([STATE, 'return <p id={useId()}>{open}</p>;'].join('\n')),
        'block.reactive.tsx': card([STATE, '{ return <p>{open && text}</p>; }'].join('\n')),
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

        expect(client).toContain('if (!open) return <button onClick={() => setOpen(true)}>');
        expect(client).toContain(
          'if (text === null) return null;\n// Only on this path.\nconst size = text.length;',
        );
        expect(client).toContain('const label = String(size); return <b>{label}</b>;');
        expect(client).toContain('else { return <i>Empty</i>; }');
        expect(output(result, app, 'other.client.tsx')).toContain('if (n) { if (text)');
      } finally {
        await removed(app);
      }
    },
  );

  it.for([true, false])(
    'moves only a shared, affordable host into the server view with authority %s',
    async (authority) => {
      const expensive = 'div className="a-very-long-literal-wrapper-too-expensive-for-flight"';
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: host('div', 'div'),
        'different.reactive.tsx': host('div', 'div hidden'),
        'expensive.reactive.tsx': host(expensive, expensive),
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

        expect(client).toContain('if (open) return <b>Shown</b>');
        expect(client).not.toContain('<div>');

        const view = output(result, app, authority ? 'card.view.tsx' : 'card.root.tsx');

        expect(view).toContain('<div>');
        expect(view).not.toContain('open');
        expect(output(result, app, 'different.client.tsx')).toContain('<div hidden>');
        expect(output(result, app, 'expensive.client.tsx')).toContain(expensive);
      } finally {
        await removed(app);
      }
    },
  );

  it('counts shared suffixes once and measures the largest path for a single update', async () => {
    const joins = 24;
    const app = await noAuthorityApp(PACKAGE, {
      [CARD]: card(
        [
          STATE,
          ...Array.from(
            { length: joins },
            (_, i) =>
              `if (open) { const name${String(i)} = text; } else { const label${String(i)} = text; }`,
          ),
          'if (open) return <div><b>A</b><b>B</b></div>;',
          'return <button onClick={() => setOpen(true)}>C</button>;',
        ].join('\n'),
      ),
    });
    let blocks = 0;
    let measured: PlanMeasures | undefined;
    choosePlansWith(({ input, build }, today) => {
      const chosen = genericVerdict(input, build, today);
      blocks = input.component.render?.blocks.length ?? 0;
      measured = chosen?.measures;
      return today;
    });
    try {
      const result = compileApp({ srcDir: app.src, outDir: app.out, appDir: app.appDir });

      expect(result.refusals).toStrictEqual([]);
      expect(blocks).toBe(3 * joins + 3);
      expect(measured).toMatchObject({ extent: [3], renders: [1], jsx: 4, text: 3 });
    } finally {
      choosePlansWith(undefined);
      await removed(app);
    }
  });

  it('counts a private component on parent updates and only itself on its own updates', async () => {
    const app = await noAuthorityApp(PACKAGE, {
      [CARD]: card(
        [
          STATE,
          'const [n, setN] = useState(0);',
          'return <section hidden={open}>',
          '  <button onClick={() => setOpen(!open)}>Toggle</button>',
          '  <button onClick={() => setN(n + 1)}>{n}</button>',
          '</section>;',
        ].join('\n'),
      ),
    });
    let measured: PlanMeasures | undefined;
    choosePlansWith(({ input, build }, today) => {
      const chosen = genericVerdict(input, build, today);
      measured = chosen?.measures;
      return chosen?.plan ?? today;
    });
    try {
      const result = compileApp({ srcDir: app.src, outDir: app.out, appDir: app.appDir });

      expect(result.refusals).toStrictEqual([]);
      expect(measured).toMatchObject({ extent: [3, 1], renders: [2, 1] });
    } finally {
      choosePlansWith(undefined);
      await removed(app);
    }
  });

  it('ranks the number of bodies run per state without treating it as a new rejection', () => {
    const broad = {
      extent: [4, 3],
      renders: [2, 2],
      jsx: 6,
      text: 0,
      props: 0,
      whole: false,
      states: false,
    };
    const narrow = { ...broad, extent: [3, 3], renders: [1, 2] };
    const traded = { ...narrow, renders: [1, 3] };

    expect(dominates(narrow, broad)).toBe(true);
    expect(dominates(traded, broad)).toBe(false);
    expect(dominates(broad, traded)).toBe(false);
    expect(noWorseMeasures(traded, broad)).toBe(true);
    expect(noWorseMeasures(broad, narrow)).toBe(false);
  });

  it('leaves the common host out of the Rolldown browser bundle', async () => {
    const app = await noAuthorityApp(PACKAGE, { [CARD]: host('div', 'div') });
    try {
      const result = compileApp({ srcDir: app.src, outDir: app.out, appDir: app.appDir });
      writeOutputs(result.outputs, app.out);
      await using build = await rolldown({
        input: path.join(app.out, 'card.client.tsx'),
        external: [/^react(?:\/|$)/u, /^@arkorlab\//u],
        logLevel: 'silent',
        platform: 'browser',
      });
      const { output: chunks } = await build.generate({ format: 'esm', minify: true });
      const code = chunks.map((chunk) => (chunk.type === 'chunk' ? chunk.code : '')).join('');

      expect(code).toContain('Click');
      expect(code).toContain('Shown');
      expect(code).not.toContain('div');
    } finally {
      await removed(app);
    }
  });

  it.for([
    'const id = useId; if (!open) return null; return id();',
    'if (!open) return null; const id = useId; return id();',
    'if (!open) return null; return React[`useId`]();',
    'if (!open) return null; return React[("useId")]();',
    'if (!open) return null; const {useId: id} = React; return id();',
  ])('refuses a hook called on one path via %s', async (body) => {
    const app = await noAuthorityApp(PACKAGE, { [CARD]: card([STATE, body].join('\n')) });
    try {
      for (const authority of [true, false]) {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals[0]?.message).toContain('unconditionally');
      }
    } finally {
      await removed(app);
    }
  });

  it.for([true, false])(
    'keeps a native initializer available to tests and exits with authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: card(
          [
            'const initial = text?.trim();',
            'const [draft] = useState(initial);',
            'if (!initial) return null;',
            'const format = (value: string) => value.toUpperCase();',
            'return <p>{draft}{format(initial)}</p>;',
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
        expect(output(result, app, 'card.client.tsx')).toContain('const initial = text?.trim()');
      } finally {
        await removed(app);
      }
    },
  );

  it.for([true, false])(
    'refuses a hook re-exported as an ordinary name with authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: [
          "import { makeId } from '@/helper';",
          card([STATE, 'if (!open) return null;', 'return <p id={makeId()} />;'].join('\n')),
        ].join('\n'),
        'helper.ts': "'use client'; export { useId as makeId } from 'react';",
      });
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals[0]?.message).toContain('unconditionally');
      } finally {
        await removed(app);
      }
    },
  );

  it.for([
    [
      "const [value] = draft('hi');",
      'export default function useDraft(v:string){return useState(v)}',
    ],
    [
      "const [value] = make('hi');",
      'export default function useDraft(v:string){return useState(v)}',
    ],
    ['const value = make();', 'export default function useDraft(){return useId()}'],
    [
      'const value = draft();',
      'const useDraft = (() => useId()) satisfies () => string; export default useDraft;',
    ],
  ])('refuses imported hook wrappers after a guard via %s', async ([call, helper]) => {
    const app = await noAuthorityApp(PACKAGE, {
      [CARD]: [
        "import draft from '@/helper';",
        card(
          [
            STATE,
            'const make = draft;',
            'if (!open) return null;',
            call,
            'return <p>{value}</p>;',
          ].join('\n'),
        ),
      ].join('\n'),
      'helper.ts': `'use client'; import {useId, useState} from 'react'; ${helper}`,
    });
    try {
      for (const authority of [true, false]) {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals[0]?.message).toContain('unconditionally');
      }
    } finally {
      await removed(app);
    }
  });

  it.for(['return <Panel setOpen={setOpen} />;', '{ return <Panel setOpen={setOpen} />; }'])(
    'passes local setters directly to ordinary children in a branch via %s',
    async (arm) => {
      const app = await noAuthorityApp(PACKAGE, {
        [CARD]: [
          "import Panel from '@/panel';",
          card([STATE, `if (open) ${arm}`, 'return <Panel setOpen={setOpen} />;'].join('\n')),
        ].join('\n'),
        'panel.tsx':
          "'use client'; export default function Panel({setOpen}: {setOpen: (v:boolean)=>void}) {return <button onClick={() => setOpen(false)}>Hide</button>}",
      });
      try {
        for (const authority of [true, false]) {
          const result = compileApp({
            authority,
            srcDir: app.src,
            outDir: app.out,
            appDir: app.appDir,
          });

          expect(result.refusals).toStrictEqual([]);
          expect(
            output(result, app, 'card.client.tsx').match(/setOpen=\{setOpen\}/gu),
          ).toHaveLength(2);
        }
      } finally {
        await removed(app);
      }
    },
  );

  it.for([
    'const action = setValue; const next = action("a");',
    'const actions = [setValue]; const next = actions[0]("a");',
    'const action = setValue; return <p ref={action} />;',
  ])('keeps branch-local aliases from writing state at render or commit: %s', async (line) => {
    const app = await noAuthorityApp(PACKAGE, {
      [CARD]: card(
        [
          'const [value, setValue] = useReactiveState(text);',
          'if(value) {',
          line,
          '}',
          'return null;',
        ].join('\n'),
      ),
    });
    try {
      const result = compileApp({ srcDir: app.src, outDir: app.out, appDir: app.appDir });

      expect(result.refusals[0]?.message).toContain('writes a state');
    } finally {
      await removed(app);
    }
  });

  it('refuses fallthrough, bypassed hooks, unsupported statements and server crossings', async () => {
    using api = openTypeScript();
    const cases = [
      ['if (open) return null;', 'Every path'],
      ['if (open) return; return null;', 'Return a value'],
      ['if (open) return null; return null; return null;', 'unreachable'],
      ['{ return <p>{open && useId()}</p>; }', 'unconditionally'],
      ['{{ return <button onClick={() => setOpen(!!useId())} />; }}', 'unconditionally'],
      ['{} return <p>{open && useId()}</p>;', 'unconditionally'],
      ['if (open) return (() => useId())(); return null;', 'unconditionally'],
      ['if (open) return null; const id = useId(); return <p>{id}</p>;', 'unconditionally'],
      [
        'if (open) return null; const [count] = useReactiveState(0); return <p>{count}</p>;',
        'State is declared',
      ],
      ['if (open) return null; useEffect(() => {}); return null;', 'client branch'],
      ['if (open) { let value = 1; return value; } return null;', 'After the state'],
      ['if (open) return <Child />; return null;', 'reactive component'],
      ['if (open) return null; return <Child />;', 'reactive component'],
      ['if (open) return null; return <b>{privateText}</b>;', 'server part'],
      ['if (privateText) return null; return <b />;', 'server part'],
    ] as const;
    for (const authority of [true, false]) {
      for (const [body, reason] of cases) {
        const app = await noAuthorityApp(PACKAGE, {
          [CARD]: [
            "import Child from '@/child.reactive';",
            card(['const privateText = String(text);', STATE, body].join('\n')),
          ].join('\n'),
          'child.reactive.tsx': 'export default function Child() {return <p>Child</p>;}',
        });
        try {
          const result = compileApp({
            api,
            authority,
            srcDir: app.src,
            outDir: app.out,
            appDir: app.appDir,
          });

          expect(result.refusals[0]?.message).toContain(
            !authority && body.includes('useReactiveState') ? 'requires an authority' : reason,
          );
        } finally {
          await removed(app);
        }
      }
    }
  });
});
