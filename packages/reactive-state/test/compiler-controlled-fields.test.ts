import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const HEADING = '<h3>Notes</h3>';
const CONTROL = '<TextInput aria-label="Saved" value={saved} onChange={setSaved} />';
const DRAFT = '<textarea value={draft} onChange={event => setDraft(event.currentTarget.value)} />';
const ROOT = '<section data-form-owner={owner}>';
const LOCAL = "const [draft, setDraft] = useReactiveState('');";
const SOURCE = `import { eq } from 'drizzle-orm';
import { useReactiveState } from '@arkorlab/reactive-state';
import { db } from '@/db';
import { todos } from '@/schema';
import { TextInput } from '@/ui';
export default function Notes() {
  const [saved, setSaved] = useReactiveState(db.todos.where(eq(todos.id, 't1')).title);
  ${LOCAL}
  const [owner] = useReactiveState(db.todos.where(eq(todos.id, 't2')).title);
  return (
    ${ROOT}
      ${HEADING}
      {/* Preserve the positions of all three children. */}
      ${CONTROL}
      <label>Draft${DRAFT}</label>
    </section>
  );
}`;

describe('controlled fields in a whole reactive client', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the host subscription in the default export and both writable hooks in one private child', async () => {
    const app = await application({
      'components/notes.reactive.tsx': SOURCE,
      'components/names.reactive.tsx': SOURCE.replaceAll('Notes', 'ControlledFields')
        .replaceAll('draft', 'children')
        .replaceAll('saved', 'inputs'),
    });
    apps.push(app);
    const compiled = compile(app);

    const client = output(compiled, app, 'components/notes.client.tsx');
    const [owner, child] = client.split('function ControlledFields(', 2);
    const parentMarkup = [
      ROOT,
      '<ControlledFields input0={saved}>',
      HEADING,
      '</ControlledFields></section>',
    ].join('');

    expect(compiled.refusals).toStrictEqual([]);

    for (const expected of [
      "export default function Notes(clientInput: ClientPartProps | { readonly states: ClientPartProps['part']['states'] })",
      "const part = 'part' in clientInput ? clientInput.part : clientInput;",
      'const saved = stateOf<States["saved"]>(part, "saved");\n  const [owner] = useReactiveState(stateOf<States["owner"]>',
      parentMarkup,
    ]) {
      expect(owner).toContain(expected);
    }

    expect(owner).not.toContain('const [saved, setSaved]');

    for (const expected of [
      'const [saved, setSaved] = useReactiveState(inputs.input0);',
      "const [draft, setDraft] = useNativeLocalState('');",
      '{inputs.children}',
      'Preserve the positions',
      CONTROL,
      DRAFT,
    ]) {
      expect(child).toContain(expected);
    }

    expect(compiled.outputs.has(path.join(app.out, 'components/notes.view.tsx'))).toBe(false);
    expect(output(compiled, app, 'components/names.client.tsx')).toContain(
      [
        `function ControlledFields$2(inputs$2: { readonly input0: StateInput<States["inputs"]>; readonly children: import('react').ReactNode }) {`,
        '  const [inputs, setSaved] = useReactiveState(inputs$2.input0);',
        "  const [children, setDraft] = useNativeLocalState('');",
        '  return <>',
        '      {inputs$2.children}',
      ].join('\n'),
    );
  });

  it('keeps the whole client on an output collision or with another JSX runtime', async () => {
    const app = await application({
      'components/occupied.reactive.tsx': SOURCE,
      'components/blocked.reactive.tsx': SOURCE,
      'components/blocked.view/nested.reactive.tsx': SOURCE,
      'components/free.reactive.tsx': SOURCE,
    });
    apps.push(app);
    await mkdir(path.join(app.out, 'components'), { recursive: true });
    await writeFile(path.join(app.out, 'components/occupied.view.tsx'), 'export default 1;');
    const collision = compile(app);

    expect(collision.refusals).toStrictEqual([]);

    for (const name of ['occupied', 'blocked']) {
      const client = output(collision, app, `components/${name}.client.tsx`);

      expect(client).toContain('Notes({ part }: ClientPartProps)');
      expect(client).not.toContain('function ControlledFields(');
      expect(output(collision, app, 'elements.ts')).not.toContain(`"components/${name}": state$`);
    }

    expect(output(collision, app, 'components/free.client.tsx')).toContain(
      'function ControlledFields(',
    );

    await rename(app.tsconfig, path.join(app.root, 'tsconfig.base.json'));
    await writeFile(
      app.tsconfig,
      JSON.stringify({
        extends: './tsconfig.base.json',
        compilerOptions: { jsxImportSource: 'theme-ui' },
      }),
    );
    const custom = compile(app);

    expect(custom.refusals).toStrictEqual([]);
    expect(output(custom, app, 'elements.ts')).not.toContain('stateClients:');
    expect(output(custom, app, 'components/free.client.tsx')).not.toContain(
      'function ControlledFields(',
    );
  });

  it('registers only the generated field owner whose retained program reads just states', async () => {
    const props = SOURCE.replace(
      'Notes()',
      'Notes({ id, unused }: { id: string; unused: string })',
    ).replace("'t1'", 'id');
    const variants = {
      projected: props,
      retained: props.replace(ROOT, '<section title={unused} data-form-owner={owner}>'),
      args: props.replace("'t2'", '(function () { return String(arguments.length); })()'),
      part: props.replace("'t2'", '((part: string) => part)(id)'),
      directive: props.replace('const [owner]', '// @ts-ignore\n  const [owner]'),
    };
    const app = await application(
      Object.fromEntries(
        Object.entries(variants).map(([name, code]) => [`components/${name}.reactive.tsx`, code]),
      ),
    );
    apps.push(app);
    const compiled = compile(app);
    const elements = output(compiled, app, 'elements.ts');

    expect(compiled.refusals).toStrictEqual([]);
    expect(elements).toContain(
      "import client$components$projected from './components/projected.client';",
    );
    expect(elements).toContain(
      "import state$components$projected from './components/projected.client.tsx';",
    );
    expect(elements).toContain('"components/projected": state$components$projected,');
    expect(output(compiled, app, 'components/projected.authority.mts')).toContain('props: {}');

    for (const name of ['retained', 'args', 'part', 'directive']) {
      expect(elements).not.toContain(`"components/${name}": state$`);
      expect(output(compiled, app, `components/${name}.client.tsx`)).toContain(
        'Notes({ part }: ClientPartProps)',
      );
    }
  });

  it('retains the original owner for a shared binding, a different control or extra render work', async () => {
    const variants = {
      shared: SOURCE.replace(HEADING, '<h3>{draft}</h3>'),
      captured: SOURCE.replace('event.currentTarget.value', 'event.currentTarget.value + owner'),
      different: SOURCE.replace('onChange={setSaved}', 'onChange={setDraft}'),
      sibling: SOURCE.replace(HEADING, '$&<input value={saved} readOnly />'),
      timing: SOURCE.replace(LOCAL, () => `${LOCAL}\n  const n = Date.now();`).replace(
        HEADING,
        '<h3>{n}</h3>',
      ),
      altered: SOURCE.replace(ROOT, '<section key={owner} data-form-owner={owner}>'),
      heading: SOURCE.replace(HEADING, '<h3><TextInput value={saved} onChange={setSaved} /></h3>'),
      lazy: SOURCE.replace("useReactiveState('')", "useReactiveState(() => '')"),
      initial: SOURCE.replace("useReactiveState('')", "useReactiveState<typeof owner>('')"),
      directive: SOURCE.replace('return (', '// @ts-ignore\n  return ('),
    };
    const app = await application(
      Object.fromEntries(
        Object.entries(variants).map(([name, code]) => [`components/${name}.reactive.tsx`, code]),
      ),
    );
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(variants)) {
      expect(output(compiled, app, `components/${name}.client.tsx`)).not.toContain(
        'function ControlledFields(',
      );
    }
  });
});
