import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import { withBrowserImports } from '../src/compiler/browser-build.ts';
import { compileApp } from '../src/compiler/index.ts';
import { application, type Application, output, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FRAMEWORK = "import { useReactiveState } from '@arkorlab/reactive-state';";
const REACT = "import { useState } from 'react';";
const CHILD = "import TodoCommands from '@/components/todo-commands.reactive';";

const AUTHORITATIVE = 'const [saved] = useReactiveState(id);';
const LOCAL = 'const [open, setOpen] = useReactiveState(false);';
const FORM = [
  FRAMEWORK,
  'export default function Form({ id }: { id: string }) {',
  AUTHORITATIVE,
  LOCAL,
  'return <button onClick={() => setOpen(!open)}>{saved}{String(open)}</button>;',
  '}',
].join('\n');

const ADJACENT_CONTROLS = [
  FRAMEWORK,
  REACT,
  'export default function Controls({ seed }: { seed: number }) {',
  '  const [saved, setSaved] = useReactiveState(seed);',
  '  const [observed, setObserved] = useState(5);',
  '  const [count, setCount] = useState(0);',
  '  return <section><button onClick={() => setSaved(saved + 1)}>{saved}{observed}</button>',
  '    <span>{count}</span><button onClick={() => setCount(count + 1)}>Add</button></section>;',
  '}',
].join('\n');

async function writeReactMapping(app: Application, mapping: string): Promise<string> {
  const config =
    mapping === 'Next tsconfig' ? path.join(app.root, 'tsconfig.app.json') : app.tsconfig;
  if (mapping === 'browser field') {
    await writeFile(
      path.join(app.root, 'package.json'),
      JSON.stringify({ browser: { react: './src/other-react.ts' } }),
    );
  } else {
    const original = await readFile(app.tsconfig, 'utf8');
    await writeFile(
      config,
      variant(original, '"paths": {', '"paths": { "react": ["./src/other-react"],'),
    );
  }
  return config;
}

describe('native React state in a compiled component', () => {
  const { apps, compile } = compilerApplications();

  it('emits native and reactive calls in source order and keeps native state in React', async () => {
    const app = await application({
      'components/mixed.reactive.tsx': [
        "import {eq} from 'drizzle-orm';",
        "import React, {useState as useLocal} from 'react';",
        FRAMEWORK,
        "import {db} from '@/db';",
        "import {todos} from '@/schema';",
        'export default function Mixed({id}:{id:string}) {',
        '  const [first, setFirst] = useLocal<string>();',
        '  const trimmed = (first ?? id).trim();',
        '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
        '  const [middle] = React.useState(() => new Set([id]));',
        '  const [active] = useReactiveState(true);',
        '  const caption = active ? title : trimmed;',
        '  const [last] = useLocal(caption);',
        '  return <button onClick={() => { setFirst(old => old ?? id); setTitle(id); }}>{middle.size}{last}</button>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/mixed.client.tsx');
    const body = client.slice(client.indexOf('export default function'));
    const calls = [
      'useLocal<string>()',
      'const trimmed =',
      'useReactiveState(stateOf',
      'React.useState(() => new Set([id]))',
      'useNativeLocalState(true)',
      'const caption =',
      'useLocal(caption)',
    ];
    const positions = calls.map((call) => body.indexOf(call));

    expect(positions).not.toContain(-1);
    expect(positions).toStrictEqual(positions.toSorted((a, b) => a - b));
    expect(body.match(/\.trim\(\)/gu)).toHaveLength(1);
    expect(body).toContain('setFirst(old => old ?? id)');

    const authority = output(compiled, app, 'components/mixed.authority.mts');

    expect(authority).toContain('title: db.todos.where(eq(todos.id, id)).title');
    expect(authority).not.toMatch(/useLocal|useState|setFirst|new Set|trimmed|\.trim\(/u);
  });

  it('specializes only direct literals after a retained hook in the same owner', async () => {
    const bound = 'const [saved] = useReactiveState(db.todos.where(eq(todos.id, id)).title);';
    const source = [
      "import { eq } from 'drizzle-orm';",
      "import { db } from '@/db';",
      "import { todos } from '@/schema';",
      variant(FORM, AUTHORITATIVE, bound),
    ].join('\n');
    const retained = {
      later: source.replace(`${bound}\n${LOCAL}`, () => `${LOCAL}\n${bound}`),
      localOnly: source.replace(bound, "const [saved] = useReactiveState('local');"),
      custom: source
        .replace(
          FRAMEWORK,
          () => `${FRAMEWORK}\nimport { useEstimate } from '@/hooks/use-estimate';`,
        )
        .replace(
          bound,
          'const [saved] = useEstimate(db.todos.where(eq(todos.id, id)).estimate, 1);',
        ),
      generic: source.replace('useReactiveState(false)', 'useReactiveState<boolean>(false)'),
      wrapped: source.replace('useReactiveState(false)', 'useReactiveState(false as boolean)'),
      lazy: source.replace('useReactiveState(false)', 'useReactiveState(() => false)'),
      nonfinite: source.replace('false', '1e999').replace('setOpen(!open)', 'setOpen(open)'),
      record: source
        .replace('false', '{ shown: false }')
        .replace('setOpen(!open)', 'setOpen(open)'),
      lexical: source.replace(
        'setOpen(!open)',
        "setOpen(eval('typeof useNativeLocalState') === 'function')",
      ),
      directive: source.replace(LOCAL, () => `// @ts-ignore\n${LOCAL}`),
    };
    const files = { ...retained, collision: source.replaceAll('saved', 'useNativeLocalState') };
    const app = await application(
      Object.fromEntries(
        Object.entries(files).map(([name, code]) => [`${name}.reactive.tsx`, code]),
      ),
    );
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(retained)) {
      const client = output(compiled, app, `${name}.client.tsx`);

      expect(client).not.toContain('useState as useNativeLocalState');
      expect(client).toContain('const [open, setOpen] = useReactiveState');
    }

    const collision = output(compiled, app, 'collision.client.tsx');

    expect(collision).toContain("import { useState as useNativeLocalState$2 } from 'react';");
    expect(collision).toContain('const [useNativeLocalState] = useReactiveState(stateOf');
    expect(collision).toContain('const [open, setOpen] = useNativeLocalState$2(false);');
  });

  it.for([true, false])(
    'checks the React import before moving adjacent controls (authority: %s)',
    async (authority) => {
      const app = await application({
        'isolated/controls.reactive.tsx': authority
          ? ADJACENT_CONTROLS
          : ADJACENT_CONTROLS.replace(FRAMEWORK, '')
              .replace('function Controls', 'async function Controls')
              .replace(
                '  const [saved',
                '  const row = await Promise.resolve({ seed });\n  const [saved',
              )
              .replace('useReactiveState(seed)', 'useState(row.seed)'),
        'other-react.ts': 'export function useState() { throw new Error("application hook"); }',
      });
      apps.push(app);
      const srcDir = path.join(app.src, 'isolated');
      const options = { appDir: path.join(srcDir, 'app'), authority, outDir: app.out, srcDir };
      const compileClient = (project: typeof options) => {
        const compiled = compileApp(project, app.tsconfig);
        return output(compiled, { ...app, out: project.outDir }, 'controls.client.tsx');
      };
      const original = compileClient(options);
      const transformed = compileClient(
        withBrowserImports({ ...options }, { ordinaryImports: false, propertyImports: true }),
      );
      const outDir = path.join(app.root, 'generated');
      await mkdir(outDir);
      await writeFile(
        path.join(outDir, 'tsconfig.json'),
        JSON.stringify({
          extends: app.tsconfig,
          compilerOptions: { paths: { react: ['../src/other-react'] } },
        }),
      );
      const nestedConfig = compileClient({ ...options, outDir });
      await writeReactMapping(app, 'source');
      const mapped = compileClient(options);
      const [owner, saved, child = ''] = original.split(/function ClientRegion(?:\$2)?\(/u, 3);

      expect(owner).not.toMatch(/\buse(?:Reactive)?State\(/u);
      expect(saved).toContain(authority ? 'useReactiveState(localOf' : 'useState((part.states');
      expect(saved).toContain('const [observed, setObserved] = useState(5)');
      expect(child).toContain('const [count, setCount] = useState(0)');
      expect(child).toContain('<span>{count}</span><button onClick={() => setCount(count + 1)}>');

      for (const client of [transformed, nestedConfig, mapped]) {
        expect(client).toContain('const [count, setCount] = useState(0)');
        expect(client).not.toContain('function ClientRegion(');
      }
    },
  );

  it.for(['source', 'declaration', 'Next tsconfig', 'browser field'])(
    'keeps framework literals and adjacent hook consumers in their owner when the %s mapping can shadow react',
    async (mapping) => {
      const app = await application({
        'isolated/form.reactive.tsx': FORM,
        'isolated/controls.reactive.tsx': ADJACENT_CONTROLS,
        ...(mapping === 'declaration'
          ? { 'other-react.d.ts': 'export declare function useState(): never;' }
          : {
              'other-react.ts':
                'export function useState() { throw new Error("application hook"); }',
            }),
      });
      apps.push(app);
      const config = await writeReactMapping(app, mapping);
      const srcDir = path.join(app.src, 'isolated');
      const compiled = compileApp(
        { appDir: path.join(srcDir, 'app'), outDir: app.out, srcDir },
        config,
      );

      expect(compiled.refusals).toStrictEqual([]);

      const client = output(compiled, app, 'form.client.tsx');

      expect(client).toContain('const [saved] = useReactiveState(localOf');
      expect(client).toContain('const [open, setOpen] = useReactiveState(false);');
      expect(client).not.toContain('useState as useNativeLocalState');

      const controls = output(compiled, app, 'controls.client.tsx');

      expect(controls).toContain('const [count, setCount] = useState(0)');
      expect(controls).not.toContain('function ClientRegion(');
    },
  );

  it('accepts a component that uses only native state, and leaves other modules named useState on their original side', async () => {
    const app = await application({
      'components/native.reactive.tsx': [
        "import * as R from 'react';",
        'export default function Native() {',
        '  const [, setValue] = R.useState(() => new Set<string>());',
        '  return <button onClick={() => setValue(new Set())}>clear</button>;',
        '}',
      ].join('\n'),
      'domain/ordinary.ts': 'export function useState(value: number) { return value; }',
      'components/ordinary.reactive.tsx': [
        "import { useState } from '@/domain/ordinary';",
        'export default function Ordinary() {',
        '  const n = useState(2);',
        '  return <p>{n}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const native = output(compiled, app, 'components/native.client.tsx');

    expect(native).toContain("import * as R from 'react';");
    expect(native).toContain('R.useState(() => new Set<string>())');
    expect(native).toContain('Native({}: ClientPartProps)');
    expect(native).not.toContain('useReactiveState');
    expect(output(compiled, app, 'components/native.authority.mts')).toContain('states: {}');
    expect(output(compiled, app, 'components/ordinary.authority.mts')).toContain(
      'const n = useState(2);',
    );
  });

  it('keeps the source meaning of imported aliases, transparent wrappers and local components', async () => {
    const app = await application({
      'components/alias.reactive.tsx': [
        "import {useState as useReactiveState} from 'react';",
        'export default function Alias() {',
        '  const [amount] = ((useReactiveState(2)) satisfies [number, unknown]);',
        '  const [first] = useReactiveState(1), [second] = useReactiveState(2);',
        '  const third = useReactiveState(3)[0];',
        '  const Local = () => { const [value] = useReactiveState(1); return <p>{value}</p>; };',
        '  return <section>{amount}{first}{second}{third}<Local/></section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/alias.client.tsx');

    expect(client).toContain("import { useState as useReactiveState } from 'react'");
    expect(client).toContain('((useReactiveState(2)) satisfies [number, unknown])');
    expect(client).toContain('const [first] = useReactiveState(1), [second] = useReactiveState(2)');
    expect(client).toContain('const third = useReactiveState(3)[0]');
    expect(client).toContain('const Local = () => { const [value] = useReactiveState(1);');
    expect(output(compiled, app, 'components/alias.authority.mts')).not.toContain(
      'useReactiveState',
    );
  });

  it('diagnoses native state crossing a site and an invalid hook position at compile time', async () => {
    const files = {
      prop: [CHILD, 'const [id] = useState("x"); return <TodoCommands id={id} projectId="p"/>;'],
      selected: [
        CHILD,
        'const id = useState("x")[0]; return <TodoCommands id={id} projectId="p"/>;',
      ],
      guard: [
        CHILD,
        'const [open] = useState(true); return <>{open && <TodoCommands id="x" projectId="p"/>}</>;',
      ],
      optional: ['', 'const [x] = useState?.(false); return <p>{x}</p>;'],
      conditional: ['', 'if (flag) { const [x] = useState(1); } return <p/>;'],
      handler: [
        FRAMEWORK,
        'const [x] = useReactiveState(flag); return <button onClick={() => useState(1)}>{x}</button>;',
      ],
      shadow: [
        '',
        'const helper = (useState: (n: number) => number) => useState(2); return <p>{helper(n => n)}</p>;',
      ],
      authorization: [
        '',
        'const [x] = useState(false); await Promise.resolve(); return <p>{x}</p>;',
      ],
      server: [
        '',
        'const secret = await Promise.resolve(flag); const [x] = useState(secret); return <p>{x}</p>;',
      ],
      framework: [
        '',
        'const [x] = useState(false); const [value] = useReactiveState(flag); return <p>{x}{value}</p>;',
      ],
    };
    const app = await application(
      Object.fromEntries(
        Object.entries(files).map(([name, [imports, body]]) => {
          const source = [
            REACT,
            imports,
            'export default async function Probe({flag}:{flag:boolean}){',
            body,
            '}',
          ].join('\n');
          return [`components/${name}.reactive.tsx`, source];
        }),
      ),
    );
    apps.push(app);
    const compiled = compile(app);
    const reasons = Object.fromEntries(
      compiled.refusals.map(({ fileName, reason }) => [fileName.split('/').at(-1), reason]),
    );

    expect(reasons).toMatchObject({
      'prop.reactive.tsx': expect.stringContaining('useReactiveState'),
      'selected.reactive.tsx': expect.stringContaining('useReactiveState'),
      'guard.reactive.tsx': expect.stringContaining('useReactiveState'),
      'conditional.reactive.tsx': expect.stringContaining('top level'),
      'optional.reactive.tsx': expect.stringContaining('top level'),
      'handler.reactive.tsx': expect.stringContaining('top level'),
      'shadow.reactive.tsx': expect.stringContaining('declared again inside it'),
      'authorization.reactive.tsx': expect.stringContaining('authorization'),
      'server.reactive.tsx': expect.stringContaining('useReactiveState(value)'),
      'framework.reactive.tsx': expect.stringContaining('imported from `@arkorlab/reactive-state`'),
    });
  });
});
