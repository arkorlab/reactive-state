import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { output, removed, typeCheck } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

const PACKAGE = path.resolve(import.meta.dirname, '..');

function panel(label: string, flow: string, before = '', reactive = false) {
  return [
    reactive
      ? "import { useReactiveState } from '@arkorlab/reactive-state';"
      : "import { useState } from 'react';",
    'export default function Panel({ compact: short }: { compact: boolean }) {',
    `const [open, setOpen] = ${reactive ? 'useReactiveState' : 'useState'}(false);`,
    before,
    label,
    flow,
    '}',
  ].join('\n');
}

const LABEL = "const label = short ? 'A' : 'B';";
const BUTTON = '<button onClick={() => setOpen(!open)}>{open}</button>';
const RETURN = ['return <p>{label}', BUTTON, '</p>;'].join('');
const BRANCH = ['if (open) return <p>{label}<i/></p>;', RETURN].join(' ');

function shared(child: string): string {
  const props = child.includes('{x}') ? '{ x }: { x: string }' : '';
  const result = (label: string) =>
    `return <>${child}<button onClick={() => setOpen(!open)}>${label}</button></>;`;
  return [
    "import { useState } from 'react';",
    `export default function Panel(${props}) {`,
    'const [open, setOpen] = useState(false);',
    `if (open) ${result('Hide')}`,
    result('Show'),
    '}',
  ].join('\n');
}

describe('the Flight cost of a shared view', () => {
  it.for([true, false])(
    'charges child positions, empty fragments and escaped strings with authority %s',
    async (authority) => {
      // The original client costs 61 fixed bytes. Opaque prop values are counted separately.
      const opaque = '{x}';
      const costly = {
        field: '<h2 id="xxxxxxxxxxxxxx">{x}</h2>',
        sibling: `${opaque}${'a'.repeat(37)}`,
        empty: '<div><></></div>',
        text: `$${'a'.repeat(36)}`,
        attribute: `<b title="$${'a'.repeat(11)}" />`,
      };
      const affordable = {
        heading: '<h2 id="xx">{x}</h2>',
        adjacent: `${opaque}${'a'.repeat(36)}`,
        fragment: '<></>ok',
        price: `$${'a'.repeat(35)}`,
        title: `<b title="$${'a'.repeat(10)}" />`,
      };
      const files: Record<string, string> = {};
      const examples = { ...costly, ...affordable };
      for (const [name, child] of Object.entries(examples)) {
        files[`${name}.reactive.tsx`] = shared(child);
      }
      const app = await noAuthorityApp(PACKAGE, files);
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals).toStrictEqual([]);

        for (const name of Object.keys(costly)) {
          expect(output(result, app, `${name}.client.tsx`)).toContain('return <>');
        }
        for (const name of Object.keys(affordable)) {
          expect(output(result, app, `${name}.client.tsx`)).toContain('return <button');
        }
      } finally {
        await removed(app);
      }
    },
  );
});

describe('placing a computed label in the server view', () => {
  it.for([true, false])(
    'preserves the Flight bound of aliased labels with authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        'small.reactive.tsx': panel("const text = short ? 'A' : 'B'; const label = text;", BRANCH),
        'large.reactive.tsx': panel(
          "const text = short ? 'A' : 'An expensive possibility never seen at the first render'; const label = text;",
          BRANCH,
        ),
        'prop.reactive.tsx': panel('const label = short;', BRANCH).replace(
          'compact: boolean',
          'compact: string',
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
        expect(output(result, app, 'small.client.tsx')).not.toContain('const label =');
        expect.soft(output(result, app, 'large.client.tsx')).toContain('const label = text;');
        expect.soft(output(result, app, 'prop.client.tsx')).toContain('const label = short;');
      } finally {
        await removed(app);
      }
    },
  );

  it.for([true, false])(
    'computes a bounded scalar once across exits and after a join with authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        'one.reactive.tsx': panel(LABEL, RETURN),
        'many.reactive.tsx': panel(
          "const active = !short; const label = active ? 'A' : 'B';",
          BRANCH,
        ),
        'joined.reactive.tsx': panel(LABEL, BRANCH, 'if (open) {}'),
        'nested.reactive.tsx': panel('', `{ ${LABEL} ${BRANCH} }`),
        ...(authority && { 'reactive.reactive.tsx': panel(LABEL, BRANCH, '', true) }),
      });
      try {
        const result = compileApp({
          authority,
          srcDir: app.src,
          outDir: app.out,
          appDir: app.appDir,
        });

        expect(result.refusals).toStrictEqual([]);

        const names = ['one', 'many', 'joined', 'nested'];
        if (authority) names.push('reactive');
        for (const name of names) {
          const client = output(result, app, `${name}.client.tsx`);

          expect(client).not.toMatch(/\b(?:label|short)\b/u);
          expect(client).toContain(BUTTON);
          expect(client.includes('if (open) return <i/>')).toBe(name !== 'one');

          const view = output(result, app, `${name}.${authority ? 'view' : 'root'}.tsx`);

          expect(view.match(/\? 'A' : 'B'/gu)).toHaveLength(1);
          expect(view).toContain('part.props["compact"]');
          expect(view).not.toContain('setOpen');
        }
        writeOutputs(result.outputs, app.out);

        expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
      } finally {
        await removed(app);
      }
    },
  );

  it.for([true, false])(
    'keeps computations with state, calls, writes, captures, conditional execution or costly text in their original scope with authority %s',
    async (authority) => {
      const app = await noAuthorityApp(PACKAGE, {
        'state.reactive.tsx': panel("const label = open ? 'A' : 'B';", BRANCH),
        'call.reactive.tsx': panel('const label = String(short);', BRANCH),
        'write.reactive.tsx': panel(LABEL, BRANCH, 'const changed = (short = open);'),
        'typed.reactive.tsx': panel(LABEL, `const value: typeof label = 'A'; ${BRANCH}`),
        'capture.reactive.tsx': panel(LABEL, `const value = () => label; ${BRANCH}`),
        'conditional.reactive.tsx': panel('', `if (open) { ${LABEL} ${RETURN} } return null;`),
        'cost.reactive.tsx': panel(
          "const label = short ? 'A' : 'An expensive possibility never seen at the first render';",
          BRANCH,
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

        for (const name of ['state', 'call', 'write', 'typed', 'capture', 'conditional', 'cost']) {
          expect(output(result, app, `${name}.client.tsx`)).toContain('const label =');
        }
      } finally {
        await removed(app);
      }
    },
  );
});
