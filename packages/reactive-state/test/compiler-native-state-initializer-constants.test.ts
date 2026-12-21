import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const SOURCE = 'components/draft.reactive.tsx';
const SERVER_WORK = [
  { file: 'await.reactive.tsx', setup: 'const label = await Promise.resolve(initialTitle);' },
  { file: 'time.reactive.tsx', setup: 'const label = Date.now();' },
  { file: 'assignment.reactive.tsx', setup: 'const label = initialTitle = "changed";' },
  {
    file: 'server-overwrite.reactive.tsx',
    setup:
      'initialTitle = String(await Promise.resolve("server")); const label = initialTitle.trim();',
  },
  {
    file: 'unknown-call.reactive.tsx',
    setup: 'const unknown = (input: string) => input; const label = unknown(initialTitle);',
  },
  {
    file: 'after-return.reactive.tsx',
    setup: 'const label = initialTitle.trim(); if (!canEdit) return <p>Stop</p>;',
  },
  { file: 'unused.reactive.tsx', setup: 'const label = initialTitle.trim(); void label;' },
  { file: 'mutable.reactive.tsx', setup: 'let label = initialTitle;' },
] as const;

function editor(body: string, imports = ''): string {
  return [
    "import { useState } from 'react';",
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    imports,
    'export default async function Draft({ title: initialTitle, canEdit }: { title: string; canEdit: boolean }) {',
    body,
    '}',
  ].join('\n');
}

function sentProps(source: string): string | undefined {
  return source.split('\n').find((line) => line.trimStart().startsWith('props:'));
}

describe('constants preparing the first native state initializer', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      expression: 'label',
      inline: 'initialTitle.trim()',
      setup: 'const label = initialTitle.trim();',
    },
    {
      expression: 'start',
      inline: '() => initialTitle.trim()',
      setup: 'const label = initialTitle.trim();\nconst start = () => label;',
    },
    {
      expression: '() => label',
      inline: '() => canEdit ? initialTitle : ""',
      setup: 'const label = canEdit ? initialTitle : "";',
    },
    {
      expression: 'snapshot',
      inline: '{ initialTitle, options: [canEdit, true] }',
      setup: 'const snapshot = { initialTitle, options: [canEdit, true] };',
    },
  ])(
    'keeps the original client evaluation of $expression',
    async ({ expression, inline, setup }) => {
      const app = await application({
        [SOURCE]: editor(
          `if (!canEdit) return <p>Locked</p>;\n${setup}\nconst [draft] = useState(${expression});\nreturn <p>{JSON.stringify(draft)}</p>;`,
        ),
        'components/inline.reactive.tsx': editor(
          `if (!canEdit) return <p>Locked</p>; const [draft] = useState(${inline}); return <p>{JSON.stringify(draft)}</p>;`,
        ),
      });
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.refusals).toStrictEqual([]);

      const client = output(compiled, app, 'components/draft.client.tsx');
      const authority = output(compiled, app, 'components/draft.authority.mts');
      const direct = output(compiled, app, 'components/inline.authority.mts');

      expect(client).toContain(setup);
      expect(client.indexOf(setup)).toBeLessThan(client.indexOf(`useState(${expression})`));
      expect(authority).toContain('if (!canEdit)');
      expect(authority).toMatch(/props: \{\s*title: initialTitle/u);
      expect(sentProps(authority)).toBe(sentProps(direct));
      expect(authority).not.toMatch(/const (?:label|start) =|useState\(/u);
    },
  );

  it('refuses server work outside each native state initializer', async () => {
    const app = await application(
      Object.fromEntries(
        SERVER_WORK.map(({ file, setup }) => {
          return [
            `components/${file}`,
            editor([setup, 'const [draft] = useState(label); return <p>{draft}</p>;'].join('\n')),
          ];
        }),
      ),
    );
    apps.push(app);
    const compiled = compile(app);
    const reasons = new Map(
      compiled.refusals.map(({ fileName, reason }) => [path.basename(fileName), reason]),
    );

    for (const { file } of SERVER_WORK) {
      expect.soft({ [file]: reasons.get(file) }).toStrictEqual({
        [file]: expect.stringContaining('server part'),
      });
    }
  });

  it('preserves the server input of a later reactive declaration', async () => {
    const app = await application({
      [SOURCE]: editor(
        'const label = initialTitle.trim(); const [draft] = useState(label); const [saved] = useReactiveState(label); return <p>{draft}{saved}</p>;',
      ),
    });
    apps.push(app);

    expect(compile(app).refusals[0]?.reason).toContain('server part');
  });

  it.each([
    'return <button onClick={() => setDraft(initial)}>{draft}</button>;',
    'const reset = () => setDraft(initial); return <button onClick={reset}>{draft}</button>;',
  ])('lets a reset handler restore the value used to initialize the draft', async (handler) => {
    const app = await application({
      [SOURCE]: editor(
        [
          'const initial = initialTitle.trim(); const [draft, setDraft] = useState(initial);',
          handler,
        ].join('\n'),
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/draft.client.tsx')).toContain('setDraft(initial)');
    expect(output(compiled, app, 'components/draft.authority.mts')).not.toContain('setDraft');
  });

  it('keeps a value needed by a reactive child on the authority', async () => {
    const app = await application({
      [SOURCE]: editor(
        'const initial = initialTitle.trim(); const [draft] = useState(initial); return <section>{draft}<TodoCommands id={initial} projectId="p"/></section>;',
        "import TodoCommands from '@/components/todo-commands.reactive';",
      ),
    });
    apps.push(app);

    expect(compile(app).refusals[0]?.reason).toContain('server part');
  });

  it('can show the initial value beside two native drafts of it', async () => {
    const app = await application({
      [SOURCE]: editor(
        'const initial = initialTitle.trim(); const [draft] = useState(initial); const other = useState(() => initial)[0]; return <p>{initial}{draft}{other}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/draft.client.tsx')).toContain(
      '{initial}{draft}{other}',
    );
  });

  it('keeps server bindings and rendered-node props off the client', async () => {
    const app = await application({
      [SOURCE]: editor(
        'const secret = await Promise.resolve(initialTitle); const label = secret.trim(); const [draft] = useState(label); return <p>{draft}</p>;',
      ),
      'components/slot.reactive.tsx': [
        "import { useState } from 'react';",
        "import type { ReactNode } from 'react';",
        'export default function Slot({children}: {children:ReactNode}) {',
        'const initial = children; const [draft] = useState(initial); return <p>{draft}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason)).toStrictEqual([
      expect.stringContaining('server part'),
      expect.stringContaining('server part'),
    ]);
  });
});
