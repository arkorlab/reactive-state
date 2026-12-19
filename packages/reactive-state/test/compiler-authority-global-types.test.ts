import { describe, expect, it } from 'vitest';

import { application, output, refusalOf } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * The program for the authority writes `satisfies Readonly<Record<string, ProgramUpdater>>` of its
 * updaters, which reads the global types `Readonly` and `Record`. An import it writes under its own
 * name — a type the props annotation names, a name the server part reads — that takes either name
 * would take the global's reads there, and the module the compile wrote would not type-check
 * (`Type 'Record' is not generic`). It is refused at the import, as one that takes `Object` is: the
 * import is read under its own name by the code that is copied, so it cannot be written under
 * another.
 */

/** The lines every component below opens with. */
const OPENING = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { eq } from 'drizzle-orm';",
  "import { db } from '@/db';",
  "import { todos } from '@/schema';",
];

/** The state of a title. */
const TITLE = [
  '  const row = db.todos.where(eq(todos.id, id));',
  '  const [title, setTitle] = useReactiveState(row.title);',
];

/** A component whose props annotation names the type `name`, which `@/records` exports. */
function typed(name: string): string {
  return [
    ...OPENING,
    `import type { ${name} } from '@/records';`,
    `export default function Editor({ id, note }: { id: string; note: ${name} }) {`,
    ...TITLE,
    '  return <button onClick={() => setTitle(String(note))}>{title}</button>;',
    '}',
    '',
  ].join('\n');
}

/** A component whose server part calls `name`, which `@/records` exports, as a guard. */
function guarded(name: string): string {
  return [
    ...OPENING,
    `import { ${name} } from '@/records';`,
    'export default function Editor({ id }: { id: string }) {',
    `  if (!${name}(id)) return <p>Locked</p>;`,
    ...TITLE,
    "  return <button onClick={() => setTitle('x')}>{title}</button>;",
    '}',
    '',
  ].join('\n');
}

describe('imports of the program for the authority that take the name of a global type it writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(['Readonly', 'Record'])(
    'refuses a type the props annotation names, `%s`',
    async (name) => {
      const app = await application({
        'components/editor.reactive.tsx': typed(name),
        'records.ts': `export type ${name} = string;\n`,
      });
      apps.push(app);
      const { message } = refusalOf(compile(app));

      expect(message).toContain(`\`${name}\` is imported here`);
      expect(message).toContain(`the program's own code reads the global type \`${name}\``);
      expect(message).toContain('Import it under another name.');
    },
  );

  it.each(['Readonly', 'Record'])('refuses a value the server part reads, `%s`', async (name) => {
    const app = await application({
      'components/editor.reactive.tsx': guarded(name),
      'records.ts': `export function ${name}(id: string): boolean {\n  return id !== '';\n}\n`,
    });
    apps.push(app);
    const { message } = refusalOf(compile(app));

    expect(message).toContain(`\`${name}\` is imported here`);
    expect(message).toContain(`the program's own code reads the global type \`${name}\``);
  });

  it('takes a type of another name, and writes the updaters by the globals', async () => {
    const app = await application({
      'components/editor.reactive.tsx': typed('Note'),
      'records.ts': 'export type Note = string;\n',
    });
    apps.push(app);
    const compiled = compile(app);
    const authority = output(compiled, app, 'components/editor.authority.mts');

    expect(compiled.refusals).toStrictEqual([]);
    expect(authority).toContain("import type { Note } from '@/records';");
    expect(authority).toContain('} satisfies Readonly<Record<string, ProgramUpdater>>);');
  });

  it('takes a reactive component named `Record`, which the program binds by a constant', async () => {
    const app = await application({
      'components/editor.reactive.tsx': [
        ...OPENING,
        "import Record from '@/components/record.reactive';",
        'export default function Editor({ id }: { id: string }) {',
        ...TITLE,
        "  return <section><Record id={id} /><button onClick={() => setTitle('x')}>{title}</button></section>;",
        '}',
        '',
      ].join('\n'),
      'components/record.reactive.tsx': [
        'export default function Record({ id }: { id: string }) {',
        '  return <i>{id}</i>;',
        '}',
        '',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});
