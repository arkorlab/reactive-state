import { describe, expect, it } from 'vitest';

import { application, output, positionOf } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const ROW = 'const row = db.todos.where(eq(todos.id, id));';
const DRAFT = 'const [draft] = useState(seed);';
const LITERAL = "const [draft] = useState('');";
const BIND = 'const [saved] = useReactiveState(field);';
const RETURN = 'return <p>{draft}{saved}</p>;';

function editor(...body: readonly string[]): string {
  return [
    "import { eq } from 'drizzle-orm';",
    "import { useState } from 'react';",
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import { db } from '@/db';",
    "import { todos } from '@/schema';",
    'export default function Editor({id, initial: seed, editing, count}:',
    '  {id: string; initial: string; editing: boolean; count: number}) {',
    ...body,
    '}',
  ].join('\n');
}

describe('field placement after native draft state', () => {
  const { apps, compile } = compilerApplications();

  it('keeps a primitive prop in its native hook and binds only the named fields on the authority', async () => {
    const from = 'db.todos.where(eq(todos.id, id))';
    const pattern = '{title: field, completed}';
    const caption = 'const caption = draft.trim();';
    const body = [
      caption,
      BIND,
      'const [checked] = useReactiveState(completed);',
      'return <p>{caption}{checked ? saved : ""}</p>;',
    ];
    const guard = 'if (!editing) return <p>Locked</p>;';
    const direct = `const ${pattern} = ${from};`;
    const fromAlias = `const ${pattern} = alias;`;
    const alias = 'const alias = row;';
    const app = await application({
      'components/direct.reactive.tsx': editor(guard, DRAFT, direct, ...body),
      'components/from-row.reactive.tsx': editor(LITERAL, ROW, alias, fromAlias, ...body),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [component, statement] of [
      ['direct', direct],
      ['from-row', fromAlias],
    ] as const) {
      const authority = output(compiled, app, `components/${component}.authority.mts`);
      const client = output(compiled, app, `components/${component}.client.tsx`);

      expect([
        authority.split(statement).length - 1,
        authority.split(from).length - 1,
      ]).toStrictEqual([1, 1]);
      expect(authority).toContain('saved: field');
      expect(authority).toContain('checked: completed');
      expect(client).toContain(caption);
      expect(client).not.toMatch(/@\/db|@\/schema|drizzle-orm|db\.todos|completed|const alias/u);
    }

    const directAuthority = output(compiled, app, 'components/direct.authority.mts');

    expect(directAuthority.slice(0, directAuthority.indexOf(direct))).toContain('if (!editing)');
    expect(directAuthority).toContain('props: { initial: seed }');
  });

  it('binds a row after string, boolean and number props initialize consecutive native states', async () => {
    const app = await application({
      'components/props.reactive.tsx': editor(
        DRAFT,
        'const [open] = useState(editing);',
        'const [step] = useState(count);',
        ROW,
        'const [saved] = useReactiveState(row.title);',
        'return <p>{open ? saved : draft}{step}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const propsAuthority = output(compiled, app, 'components/props.authority.mts');
    const propsClient = output(compiled, app, 'components/props.client.tsx');

    expect(propsAuthority).toContain('props: { initial: seed, editing, count }');
    expect(propsClient).toContain(DRAFT);
    expect(propsClient).toContain('useState(editing)');
    expect(propsClient).toContain('useState(count)');
  });

  it('moves only field references past display constants and native hooks in source order', async () => {
    const guard = 'if (!editing) return <p>Locked</p>;';
    const caption = "const caption = draft === '' ? 'Saved' : 'Editing';";
    const open = 'const [open] = useState(false);';
    const field = "const field = row['title'];";
    const checked = "const [checked] = useReactiveState(row['completed']);";
    const app = await application({
      'components/interleaved.reactive.tsx': editor(
        guard,
        DRAFT,
        caption,
        ROW,
        open,
        field,
        checked,
        BIND,
        'return <p>{open ? caption : saved}{checked ? draft : ""}</p>;',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const authority = output(compiled, app, 'components/interleaved.authority.mts');
    const client = output(compiled, app, 'components/interleaved.client.tsx');

    expect(authority.split(ROW)).toStrictEqual([
      expect.stringContaining('if (!editing)'),
      expect.stringContaining(field),
    ]);
    expect(authority).toContain("checked: row['completed']");
    expect(authority).toContain('saved: field');
    expect(authority).toContain('props: { initial: seed }');
    expect(client.split(caption)).toStrictEqual([
      expect.stringContaining(DRAFT),
      expect.stringContaining(open),
    ]);
    expect(client).not.toMatch(/db\.todos|row\[|const field/u);
  });

  it('binds static string field names from direct references and object patterns', async () => {
    const selected = "const field = db.todos.where(eq(todos.id, id))['title'];";
    const quoted = "const { 'title': field } = db.todos.where(eq(todos.id, id));";
    const app = await application({
      'components/selected.reactive.tsx': editor(LITERAL, selected, BIND, RETURN),
      'components/quoted.reactive.tsx': editor(LITERAL, quoted, BIND, RETURN),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, statement] of [
      ['selected', selected],
      ['quoted', quoted],
    ] as const) {
      const authority = output(compiled, app, `components/${name}.authority.mts`);

      expect(authority.split(statement)).toHaveLength(2);
      expect(authority).toContain('saved: field');
    }
  });

  it('keeps observable, forward and mixed reads between field references on the positional path', async () => {
    const selected = (gap: string, key = "['title']", answer = RETURN) =>
      editor(LITERAL, ROW, gap, `const field = row${key};`, BIND, answer);
    const caption = "const caption = draft ? 'Editing' : 'Saved';";
    const usingCaption = 'return <p>{caption}{saved}</p>;';
    const cases = {
      applicationCall: selected('const caption = draft.trim();', "['title']", usingCaption),
      forwardState: selected(
        "const caption = saved ? 'Saved' : 'Editing';",
        "['title']",
        usingCaption,
      ),
      lazyHook: selected("const [copy] = useState(() => '');"),
      mixedCapture: editor(
        LITERAL,
        ROW,
        caption,
        "const field = row['title'];",
        BIND,
        'const [other] = useReactiveState(caption);',
        usingCaption,
      ),
      dynamicKey: selected('const [open] = useState(false);', '[seed]'),
      optionalAccess: selected('const [open] = useState(false);', "?.['title']"),
      reservedKey: selected('const [open] = useState(false);', "['id']"),
      invalidKey: selected('const [open] = useState(false);', "['bad-key']"),
      mixedField: selected(
        'const [open] = useState(false);',
        "['title']",
        'return <p>{saved}{row.title.id}</p>;',
      ),
      quotedMethod: editor(
        LITERAL,
        "const field = db.todos['where'](eq(todos.id, id))['title'];",
        BIND,
        RETURN,
      ),
    };
    const files = Object.fromEntries(
      Object.entries(cases).map(([name, text]) => [`components/${name}.reactive.tsx`, text]),
    );
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.outputs.size).toBe(0);
    expect(compiled.refusals).toHaveLength(Object.keys(files).length);

    for (const fileName of Object.keys(files)) {
      expect(compiled.refusals).toContainEqual(
        expect.objectContaining({
          fileName,
          reason: expect.stringContaining('a module only the authority runs'),
        }),
      );
    }
  });

  it('retains the original refusal for observable initializers and incomplete field patterns', async () => {
    const from = '= db.todos.where(eq(todos.id, id));';
    const pattern = (binding: string) => `const ${binding} ${from}`;
    const ordinary = (input: string, ...before: readonly string[]) => {
      return editor(
        ...before,
        `const [draft] = useState(${input});`,
        ROW,
        'const field = row.title;',
        BIND,
        RETURN,
      );
    };
    const source = (binding: string) => editor(LITERAL, pattern(binding), BIND, RETURN);
    const cases = {
      computed: source('{[seed]: field}'),
      empty: editor(LITERAL, pattern('{}'), 'const [saved] = useReactiveState(0);', RETURN),
      fallback: source('{title: field = seed.trim()}'),
      nested: source('{title: {id: field}}'),
      rest: source('{...field}'),
      quotedId: source('{"id": field}'),
      quotedInvalid: source('{"bad-key": field}'),
      computedLiteral: source('{["title"]: field}'),
      invalid: source('{$private: field}'),
      recordId: source('{id: field}'),
      fromField: editor(LITERAL, ROW, 'const {field} = row.title;', BIND, RETURN),
      partial: source('{title: field, completed}'),
      mixed: editor(
        LITERAL,
        pattern('{title: field, completed}'),
        BIND,
        'return <p>{draft}{saved}{completed.id}</p>;',
      ),
      prepared: editor(
        'const first = seed.trim();',
        'const [draft] = useState(first);',
        ROW,
        'const field = row.title;',
        BIND,
        RETURN,
      ),
      later: editor(
        'const [draft] = useState(first);',
        ROW,
        'const first = seed;',
        'const field = row.title;',
        BIND,
        RETURN,
      ),
      otherState: editor(
        LITERAL,
        'const [copy] = useState(draft);',
        ROW,
        'const field = row.title;',
        BIND,
        RETURN,
      ),
      lazy: ordinary('() => seed'),
      fn: ordinary('seed').replace('initial: string;', 'initial: () => string;'),
      eager: ordinary('seed.trim()'),
      optional: ordinary('seed').replace('initial: string;', 'initial?: string;'),
      object: ordinary('seed').replace('initial: string;', 'initial: { title: string };'),
      written: ordinary('seed', "seed = 'updated';"),
    };
    const files = Object.fromEntries(
      Object.entries(cases).map(([name, text]) => [`components/${name}.reactive.tsx`, text]),
    );
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.outputs.size).toBe(0);
    expect(compiled.refusals).toHaveLength(Object.keys(files).length);

    for (const [fileName, text] of Object.entries(files)) {
      expect(compiled.refusals).toContainEqual(
        expect.objectContaining({
          fileName,
          ...positionOf(text, 'db.todos.where'),
          reason: expect.stringContaining('a module only the authority runs'),
        }),
      );
    }
  });
});
