import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const checkbox =
  '<input type="checkbox" aria-label="Done" checked={done} onChange={event => setDone(event.currentTarget.checked)} />';
const title =
  '<input className="title" maxLength={200} value={title} onChange={e => setTitle(e.currentTarget.value)} />';
const source = [
  "import { eq } from 'drizzle-orm';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { db } from '@/db';",
  "import { todos } from '@/schema';",
  'export default function Fields({ id }: { id: string }) {',
  '  const row = db.todos.where(eq(todos.id, id));',
  '  const [done, setDone] = useReactiveState(row.completed);',
  '  const [title, setTitle] = useReactiveState(row.title);',
  `  return <>\n    ${checkbox}\n    ${title}\n  </>;`,
  '}',
].join('\n');

describe('the direct client input for a pair of controlled fields', () => {
  const { apps, compile } = compilerApplications();

  it('registers the generated client with both inputs and drops the narrow registration when it reads a prop', async () => {
    const file = 'fields.reactive.tsx';
    const app = await application({ [file]: source });
    apps.push(app);
    const first = compile(app);
    const elements = output(first, app, 'elements.ts');
    const client = output(first, app, 'fields.client.tsx');
    const refs = [...elements.matchAll(/"fields": ([\w$]+),/gu)].map((match) => match[1]);

    expect(refs).toStrictEqual(['client$fields', 'state$fields']);
    expect(first.outputs.has(path.join(app.out, 'fields.view.tsx'))).toBe(false);
    expect(client).toContain(`    ${checkbox}\n    ${title}`);
    expect(output(first, app, 'fields.authority.mts')).toContain(
      'states: { done: row.completed, title: row.title }',
    );

    await writeFile(
      path.join(app.src, file),
      variant(source, 'aria-label="Done"', 'aria-label={id}'),
    );
    const changed = compile(app);

    expect([first.refusals, changed.refusals]).toStrictEqual([[], []]);
    expect(changed.buildId).not.toBe(first.buildId);
    expect(output(changed, app, 'elements.ts')).not.toContain('"fields": state$');
    expect(output(changed, app, 'fields.client.tsx')).toContain(
      'Fields({ part }: ClientPartProps)',
    );
  });

  it('preserves a full-part client override and avoids a generated parameter collision', async () => {
    const named = source
      .replaceAll('[title,', '[clientInput,')
      .replaceAll('value={title}', 'value={clientInput}');
    const app = await application({ 'fields.reactive.tsx': named });
    apps.push(app);
    const compiled = compile(app);
    writeOutputs(compiled.outputs, app.out);
    await writeFile(
      path.join(app.out, 'fields.client.ts'),
      [
        "import type { ClientPartProps } from '@arkorlab/reactive-state/react';",
        "export default function Override({ part }: ClientPartProps) { return part.slots['label']; }",
      ].join('\n'),
    );
    const checked = typeCheck(app);
    const elements = output(compiled, app, 'elements.ts');

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
    expect(elements).toContain("import client$fields from './fields.client';");
    expect(elements).toContain("import state$fields from './fields.client.tsx';");
    expect(output(compiled, app, 'fields.client.tsx')).toContain('const [clientInput, setTitle]');
  });

  it('keeps full input for other JSX, change handlers, hook owners and lexical argument reads', async () => {
    const cases: Record<string, readonly [string, string]> = {
      'same-control': [title, checkbox],
      'wrong-field': ['e.currentTarget.value', 'String(e.currentTarget.checked)'],
      'wrong-event': ['e.currentTarget.value', 'e.target.value'],
      'wrapped-handler': [
        'setTitle(e.currentTarget.value)',
        'setTitle(e.currentTarget.value.trim())',
      ],
      'computed-attribute': ['maxLength={200}', 'maxLength={title.length}'],
      keyed: ['maxLength={200}', 'key="title"'],
      ref: ['maxLength={200}', 'ref={null}'],
      spread: ['maxLength={200}', '{...{ maxLength: 200 }}'],
      'third-input': [title, `${title}<input readOnly />`],
      'extra-expression': ['return <>', 'return <>{null}'],
      'same-state': ['value={title}', 'value={done}'],
      'different-setter': [
        'e => setTitle(e.currentTarget.value)',
        'e => setDone(e.currentTarget.checked)',
      ],
      'ts-directive': ['return <>', '// @ts-ignore\n  return <>'],
      local: ['useReactiveState(row.title)', "useReactiveState('')"],
      retained: ['return <>', 'const length = title.length;\n  return <>'],
      arguments: [
        'eq(todos.id, id)',
        'eq(todos.id, (function (value: string) { return arguments.length ? value : ""; })(id))',
      ],
      part: ['eq(todos.id, id)', 'eq(todos.id, ((part: string) => part)(id))'],
      eval: ['e.currentTarget.value', 'String(eval("part"))'],
    };
    const files: Record<string, string> = {};
    for (const [name, [from, to]] of Object.entries(cases)) {
      files[`${name}.reactive.tsx`] = variant(source, from, to);
    }
    const withCommands = `import Commands from '@/components/todo-commands.reactive';\n${source}`;
    const slot = '<Commands projectId="p1" id="t1" />';
    const site = '<Commands projectId="p1" id={title} />';
    const customHook = `import { useTitle } from '@/hooks/use-title';\n${source}`;
    const app = await application({
      ...files,
      'slot.reactive.tsx': variant(withCommands, title, `${title}${slot}`),
      'site.reactive.tsx': variant(withCommands, title, `${title}${site}`).replace(
        'useReactiveState(row.title)',
        'useReactiveState(id)',
      ),
      'custom.reactive.tsx': variant(
        customHook,
        'useReactiveState(row.title)',
        'useTitle(row.title)',
      ),
      'hooks/use-title.ts': [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import type { FieldRef } from '@arkorlab/reactive-state/program';",
        'export function useTitle(ref: FieldRef<string>) {',
        '  const [value, setValue] = useReactiveState(ref);',
        '  return [value, setValue] as const;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    const elements = output(compiled, app, 'elements.ts');

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of [...Object.keys(cases), 'custom', 'slot', 'site']) {
      expect(elements).not.toContain(`"${name}": state$`);
    }

    expect(output(compiled, app, 'site.authority.mts')).toContain('sites: {');
    expect(output(compiled, app, 'slot.authority.mts')).toContain('slots: {');

    for (const name of [...Object.keys(cases), 'custom']) {
      expect(output(compiled, app, `${name}.client.tsx`)).toContain(
        'Fields({ part }: ClientPartProps)',
      );
    }
  });
});
