import { describe, expect, it } from 'vitest';

import { application, output, positionOf } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const LABEL = "const label = compact ? 'Edit' : 'Edit title';";
const DRAFT = 'const [open, setOpen] = useState(false);';
const ROW = 'const row = db.todos.where(eq(todos.id, id));';
const STATE = 'const [title, setTitle] = useReactiveState(row.title);';
const BUTTON =
  'return <button onClick={() => { setOpen(!open); setTitle(label); }}>{open ? title : label}</button>;';

function editor(...statements: readonly string[]): string {
  return [
    "import { and, eq } from 'drizzle-orm';",
    "import { useState } from 'react';",
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import { db } from '@/db';",
    "import { projects, todos } from '@/schema';",
    'export default function Editor({ id, compact, allowed }: { id: string; compact: boolean; allowed: boolean }) {',
    ...statements.map((statement) => `  ${statement}`),
    '}',
  ].join('\n');
}

function expectInOrder(source: string, ...fragments: readonly string[]): void {
  const positions = fragments.map((fragment) => source.indexOf(fragment));

  expect(positions).not.toContain(-1);
  expect(positions).toStrictEqual(positions.toSorted((a, b) => a - b));
}

function draftControls(expression: string): readonly string[] {
  const child = '{value}';
  return [
    `const [value, setValue] = useState(${expression});`,
    `return <button title={${expression}} onClick={() => { setOpen(!open); setValue(${expression}); }}>${child}</button>;`,
  ];
}

describe('dependency placement for component constants', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the same field, client props and hook order at each supported source position', async () => {
    const guard = 'if (!allowed) return <p>Locked</p>;';
    const bodies = {
      manual: [ROW, DRAFT, LABEL, STATE],
      client: [ROW, LABEL, DRAFT, STATE],
      authority: [DRAFT, ROW, LABEL, STATE],
      both: [LABEL, DRAFT, ROW, STATE],
    };
    const app = await application(
      Object.fromEntries(
        Object.entries(bodies).map(([name, statements]) => {
          const source = editor(guard, ...statements, BUTTON);
          return [`components/${name}.reactive.tsx`, source];
        }),
      ),
    );
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(bodies)) {
      const authority = output(compiled, app, `components/${name}.authority.mts`);
      const client = output(compiled, app, `components/${name}.client.tsx`);
      const props =
        name === 'client' || name === 'both'
          ? 'props: { compact: !!compact }'
          : 'props: { compact }';

      expectInOrder(authority, 'if (!allowed)', ROW, props, 'title: row.title');

      expect(authority).not.toMatch(/useState|setOpen|const label/u);
      expect(authority).toContain('keys: ["title"], kind: "set"');
      expect(client).toContain(LABEL);

      expectInOrder(client, DRAFT, 'useReactiveState(stateOf', BUTTON);

      expect(client).not.toMatch(
        /@\/db|@\/schema|drizzle-orm|db\.todos|row\.title|if \(!allowed\)/u,
      );
    }
  });

  it('follows a scalar through a handler and keeps an authority-started state on the authority', async () => {
    const handler = 'const reset = () => setDraft(caption);';
    const app = await application({
      'components/reset.reactive.tsx': editor(
        LABEL,
        'const caption = label;',
        'const [active] = useReactiveState(true);',
        'const [draft, setDraft] = useState("");',
        handler,
        'return <button onClick={reset}>{active ? draft : ""}</button>;',
      ),
      'components/follow.reactive.tsx': editor(
        LABEL,
        DRAFT,
        'const [value] = useReactiveState(label);',
        'return <p>{open ? value : ""}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const reset = output(compiled, app, 'components/reset.client.tsx');

    expectInOrder(reset, LABEL, 'const caption = label;', handler);

    expect(output(compiled, app, 'components/reset.authority.mts')).not.toContain(LABEL);

    const authority = output(compiled, app, 'components/follow.authority.mts');

    expectInOrder(authority, LABEL, 'props: {}', 'value: label');

    expect(output(compiled, app, 'components/follow.client.tsx')).not.toContain(LABEL);
  });

  it('follows display constants into JSX, a draft initializer and its reset handler', async () => {
    const guard = 'if (!allowed) return <p>Locked</p>;';
    const expression = 'open ? label : "Closed"';
    const caption = `const caption = ${expression};`;
    const display = 'const display = caption || "Default";';
    const fromName = draftControls('display');
    const fromExpression = draftControls(`(${expression}) || "Default"`);
    const savedCaption = 'const caption = completed ? label : "Closed";';
    const app = await application({
      'components/named.reactive.tsx': editor(guard, LABEL, DRAFT, caption, display, ...fromName),
      'components/inline.reactive.tsx': editor(guard, LABEL, DRAFT, ...fromExpression),
      'components/saved.reactive.tsx': editor(
        guard,
        ROW,
        LABEL,
        'const [completed] = useReactiveState(row.completed);',
        savedCaption,
        'return <p>{caption}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of ['inline', 'named']) {
      const authority = output(compiled, app, `components/${name}.authority.mts`);

      expectInOrder(authority, 'if (!allowed)', 'props: { compact: !!compact }', 'states: {}');

      expect(authority).not.toMatch(/const label|const caption|const display|useState\(/u);
    }
    const named = output(compiled, app, 'components/named.client.tsx');
    const direct = output(compiled, app, 'components/inline.client.tsx');

    expectInOrder(named, LABEL, DRAFT, caption, display, ...fromName);
    expectInOrder(direct, LABEL, DRAFT, ...fromExpression);
    expectInOrder(
      output(compiled, app, 'components/saved.authority.mts'),
      'if (!allowed)',
      ROW,
      'props: { compact: !!compact }',
      'completed: row.completed',
    );
    expectInOrder(
      output(compiled, app, 'components/saved.client.tsx'),
      LABEL,
      'useReactiveState(stateOf',
      savedCaption,
      'return <p>{caption}</p>;',
    );

    expect(named.split(caption)).toHaveLength(2);
  });

  it('binds fields through a named database import and row or field constants', async () => {
    const table = 'store.todos.where(eq(todos.id, "t1"))';
    const row = `const row = ${table};`;
    const direct = `const field = ${table}.title;`;
    const field = 'const field = row.title;';
    const title = 'const [title] = useReactiveState(field);';
    const checked = 'const [checked] = useReactiveState(row.completed);';
    const other = 'const other = store.todos.where(eq(todos.id, "t2")).completed;';
    const alias = 'const completed = other;';
    const app = await application({
      'components/direct.reactive.tsx': editor(
        DRAFT,
        direct,
        title,
        'return <p>{open ? title : ""}</p>;',
      ).replace('import { db }', 'import { db as store }'),
      'components/fields.reactive.tsx': editor(
        DRAFT,
        row,
        field,
        title,
        checked,
        'return <p>{open && checked ? title : ""}</p>;',
      ).replace('import { db }', 'import { db as store }'),
      'components/pair.reactive.tsx': editor(
        DRAFT,
        row,
        other,
        field,
        alias,
        title,
        'const [checked] = useReactiveState(completed);',
        'return <p>{open && checked ? title : ""}</p>;',
      ).replace('import { db }', 'import { db as store }'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const one = output(compiled, app, 'components/direct.authority.mts');
    const two = output(compiled, app, 'components/fields.authority.mts');
    const pair = output(compiled, app, 'components/pair.authority.mts');

    expectInOrder(one, direct, 'props: {}', 'title: field');
    expectInOrder(two, row, field, 'props: {}', 'title: field', 'checked: row.completed');
    expectInOrder(
      pair,
      row,
      other,
      field,
      alias,
      'props: {}',
      'title: field',
      'checked: completed',
    );

    expect(two.match(/\.where\(/gu)).toHaveLength(1);
    expect(pair.match(/\.where\(/gu)).toHaveLength(2);

    for (const name of ['direct', 'fields', 'pair']) {
      expect(output(compiled, app, `components/${name}.client.tsx`)).not.toMatch(
        /@\/db|@\/schema|drizzle-orm|store\.todos|row\.title/u,
      );
    }
  });

  it('places a row whose condition reads props, literals and imported columns and operators', async () => {
    const guard = 'if (!allowed) return <p>Locked</p>;';
    const row = 'const row = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, "p1")));';
    const returned = 'return <button onClick={() => setOpen(!open)}>{open ? title : ""}</button>;';
    const app = await application({
      'components/condition.reactive.tsx': editor(guard, DRAFT, row, STATE, returned),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const authority = output(compiled, app, 'components/condition.authority.mts');
    const client = output(compiled, app, 'components/condition.client.tsx');

    expectInOrder(authority, 'if (!allowed)', row, 'props: {}', 'title: row.title');
    expectInOrder(client, DRAFT, 'useReactiveState(stateOf', returned);

    expect(authority).not.toContain('useState');
    expect(client).not.toMatch(/@\/db|@\/schema|drizzle-orm|db\.todos|if \(!allowed\)/u);
  });

  it('places a row whose condition reads a negative number or a bigint', async () => {
    const guard = 'if (!allowed) return <p>Locked</p>;';
    const returned = 'return <button onClick={() => setOpen(!open)}>{open ? title : ""}</button>;';
    // One literal of each, each beside the row's key: a row is named by distinct columns.
    const rows = {
      signed: 'const row = db.todos.where(and(eq(todos.id, id), eq(todos.estimate, -1)));',
      big: 'const row = db.todos.where(and(eq(todos.id, id), eq(todos.estimate, 2n)));',
    };
    const files: Record<string, string> = {};
    for (const [name, row] of Object.entries(rows))
      files[`components/${name}.reactive.tsx`] = editor(guard, DRAFT, row, STATE, returned);
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, row] of Object.entries(rows)) {
      const authority = output(compiled, app, `components/${name}.authority.mts`);

      expectInOrder(authority, 'if (!allowed)', row, 'props: {}', 'title: row.title');
    }
  });

  it('leaves a condition reading a local, a state or a call of its own on the positional path', async () => {
    const returned = 'return <p>{open ? title : ""}</p>;';
    const placed = (condition: string, ...before: readonly string[]) =>
      editor(...before, DRAFT, `const row = db.todos.where(${condition});`, STATE, returned);
    const cases = {
      local: placed('eq(todos.id, key)', 'const key = id;'),
      ownCall: placed('eq(todos.id, keyOf())', 'const keyOf = () => id;'),
      state: placed('eq(todos.completed, open)'),
      writtenProp: placed('eq(todos.id, id)', 'id = id.trim();'),
      propMethod: placed('eq(todos.id, id.trim())'),
      optionalCall: placed('eq?.(todos.id, id)'),
    };
    const files: Record<string, string> = {};
    for (const [name, source] of Object.entries(cases))
      files[`components/${name}.reactive.tsx`] = source;
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    const privateDatabase = expect.stringContaining('a module only the authority runs');

    expect(compiled.outputs.size).toBe(0);
    expect(
      Object.fromEntries(compiled.refusals.map(({ fileName, reason }) => [fileName, reason])),
    ).toStrictEqual(
      Object.fromEntries(Object.keys(files).map((fileName) => [fileName, privateDatabase])),
    );
  });

  it('preserves the positional database refusal when only some references can move', async () => {
    const other = 'const project = db.projects.where(eq(projects.id, "p1"));';
    const published = 'const [published] = useReactiveState(project.published);';
    const returned = 'return <p>{open && published ? title : ""}</p>;';
    const cases = {
      barrier: editor(
        DRAFT,
        ROW,
        'const upper = id.toUpperCase();',
        other,
        STATE,
        published,
        returned,
      ),
      afterState: editor(DRAFT, ROW, STATE, other, published, returned),
      clientRead: editor(
        DRAFT,
        ROW,
        other,
        STATE,
        published,
        'return <p data-id={project.title.id}>{open && published ? title : ""}</p>;',
      ),
      unused: editor(DRAFT, ROW, other, STATE, 'return <p>{open ? title : ""}</p>;'),
    };
    const files: Record<string, string> = {};
    for (const [name, source] of Object.entries(cases))
      files[`components/${name}.reactive.tsx`] = source;
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.outputs.size).toBe(0);
    expect(compiled.refusals).toHaveLength(Object.keys(files).length);

    for (const [fileName, source] of Object.entries(files)) {
      expect(compiled.refusals).toContainEqual(
        expect.objectContaining({
          fileName,
          ...positionOf(source, 'db.projects.where'),
          reason:
            "`db` is `@/db`'s, a module only the authority runs — it reads the server's modules — which the browser never imports.",
        }),
      );
    }
  });

  it('preserves refusals for server values, mixed uses and changes in evaluation order', async () => {
    const ordinary = 'return <p>{open ? "" : label}</p>;';
    const field = 'return <p>{open ? title : ""}</p>;';
    const sources = {
      projection: editor('const label = id.publicName;', DRAFT, ordinary).replace(
        'id: string;',
        'id: { publicName: string; secret: string };',
      ),
      mutation: editor('compact = !compact;', LABEL, DRAFT, ordinary),
      guard: editor(LABEL, 'if (label === "Edit") return <p>Locked</p>;', DRAFT, ordinary),
      mixed: editor(LABEL, DRAFT, 'const [value] = useReactiveState(label);', ordinary),
      masked: editor('const label = id ? "Private" : "Unknown";', DRAFT, ordinary),
      raw: editor('const label = compact;', DRAFT, ordinary),
      privateDisplay: editor(
        'const label = id ? "Present" : "Missing";',
        DRAFT,
        'const caption = open ? label : "Closed";',
        'return <p>{caption}</p>;',
      ),
      privateDependency: editor(
        'const label = id ? "Present" : "Missing";',
        DRAFT,
        'const caption = id ? label : "Closed";',
        'return <p>{open ? caption : ""}</p>;',
      ),
      mixedDisplay: editor(
        LABEL,
        DRAFT,
        'const caption = label;',
        'const badge = open ? caption : "Closed";',
        'const [saved] = useReactiveState(caption);',
        'return <p title={badge}>{saved}</p>;',
      ),
      forwardDisplay: editor(
        LABEL,
        DRAFT,
        'const caption = suffix || label;',
        'const suffix = "More";',
        'return <p>{open ? caption : ""}</p>;',
      ),
      earlyDraft: editor(
        LABEL,
        'const [draft] = useState(caption);',
        'const caption = label;',
        'return <p>{draft}</p>;',
      ),
      opaqueDisplay: editor(
        LABEL,
        DRAFT,
        'const caption = label.toUpperCase();',
        'return <p>{open ? caption : ""}</p>;',
      ),
      slot: [
        "import TodoCommands from '@/components/todo-commands.reactive';",
        editor(
          'const label = id ? "Use" : "Hidden";',
          DRAFT,
          'const labelClick = () => console.log(label);',
          'return <><button onClick={labelClick}>{String(open)}</button><TodoCommands id={(() => { const local = () => id; return "t1"; })()} projectId="p1" /></>;',
        ),
      ].join('\n'),
      unrelated: editor(DRAFT, ROW, STATE, field).replace("'@/db'", "'@/other-db'"),
      effect: [
        "import { useEffect } from 'react';",
        editor(DRAFT, 'useEffect(() => {}, [String(open)]);', ROW, STATE, field),
      ].join('\n'),
      eager: editor('const [open] = useState(id.trim() === "");', ROW, STATE, field),
      dynamic: editor(
        DRAFT,
        'const row = db.todos.where(eq(todos.id, open ? id : "t1"));',
        STATE,
        field,
      ),
      observed: editor(DRAFT, ROW, STATE, 'return <p>{title}{row.title}</p>;'),
      updater: editor(
        ROW,
        LABEL,
        STATE,
        'return <button onClick={() => setTitle(current => current + label)}>{title}</button>;',
      ),
    };
    const files: Record<string, string> = {};
    for (const [name, source] of Object.entries(sources)) {
      files[`components/${name}.reactive.tsx`] = source;
    }
    const app = await application({
      ...files,
      'other-db.ts': [
        "import type { SQL } from 'drizzle-orm';",
        "import { db as actual } from '@/db';",
        'export const db = { todos: { where(condition: SQL) { return { title: actual.todos.where(condition).title }; } } };',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const privateLabel = expect.stringContaining('`label` is computed in the server part');
    const privateDatabase = expect.stringContaining('a module only the authority runs');

    expect(
      Object.fromEntries(compiled.refusals.map(({ fileName, reason }) => [fileName, reason])),
    ).toStrictEqual({
      'components/projection.reactive.tsx': privateLabel,
      'components/mutation.reactive.tsx': privateLabel,
      'components/guard.reactive.tsx': privateLabel,
      'components/mixed.reactive.tsx': privateLabel,
      'components/masked.reactive.tsx': privateLabel,
      'components/raw.reactive.tsx': privateLabel,
      'components/privateDisplay.reactive.tsx': privateLabel,
      'components/privateDependency.reactive.tsx': privateLabel,
      'components/mixedDisplay.reactive.tsx': privateLabel,
      'components/forwardDisplay.reactive.tsx': privateLabel,
      'components/earlyDraft.reactive.tsx': privateLabel,
      'components/opaqueDisplay.reactive.tsx': privateLabel,
      'components/slot.reactive.tsx': privateLabel,
      'components/unrelated.reactive.tsx': privateDatabase,
      'components/eager.reactive.tsx': privateDatabase,
      'components/effect.reactive.tsx': privateDatabase,
      'components/dynamic.reactive.tsx': privateDatabase,
      'components/observed.reactive.tsx': privateDatabase,
      'components/updater.reactive.tsx': privateLabel,
    });
  });
});
