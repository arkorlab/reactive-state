import { describe, expect, it } from 'vitest';

import { application, output, positionOf } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const COMPONENT = 'components/editor';
const AUTHORITY = `${COMPONENT}.authority.mts`;
const STEP = "const step: number = mode === 'fast' ? 2 : 1;";
const OPEN = 'const [open, setOpen] = useState(false);';
const TASK = 'const task = db.todos.where(eq(todos.id, taskId));';
const PROJECT = 'const project = db.projects.where(eq(projects.id, projectId));';
const FALLBACK =
  "const fallback: 'New task' | 'Untitled' = initialTitle === '' ? 'New task' : 'Untitled';";
const DRAFT = 'const [draft, setDraft] = useState<string>(initialTitle);';
const FIELDS =
  'const { title: titleField, completed: doneField } = db.todos.where(eq(todos.id, id));';
const SAVED = 'const [saved, setSaved] = useReactiveState(titleField);';
const DONE = 'const [done] = useReactiveState(doneField);';
const PREVIEW = 'const preview = draft === saved ? saved : (draft || fallback);';
const TITLE_STEP = "const step: -1 | 2 = initialTitle === '' ? -1 : 2;";
const DIRTY = 'const dirty = draft !== initialTitle;';
const ROW = 'const row = db.todos.where(eq(todos.id, id));';
const TITLE_FIELD = "const { 'title': titleField } = row;";
const ESTIMATE = "const [estimate, setEstimate] = useReactiveState(row['estimate']);";

const IMPORTS = [
  "import { eq } from 'drizzle-orm';",
  "import { useState } from 'react';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { db } from '@/db';",
  "import { projects, todos } from '@/schema';",
];
const GUARD = '  if (!allowed) return <p>Locked</p>;';

function editor(declarations: readonly string[]): string {
  return [
    ...IMPORTS,
    'export default function Editor({ allowed, mode, taskId, projectId }:',
    '  { allowed: boolean; mode: string; taskId: string; projectId: string }) {',
    GUARD,
    ...declarations.map((declaration) => `  ${declaration}`),
    '  const [estimate, setEstimate] = useReactiveState(task.estimate);',
    '  const [title] = useReactiveState(project.title);',
    '  return <button data-mode={mode} aria-expanded={open} onClick={() => {',
    '    setOpen(!open); setEstimate(current => current + step);',
    '  }}>{title} {estimate}</button>;',
    '}',
  ].join('\n');
}

function titleEditor(declarations: readonly string[]): string {
  return [
    ...IMPORTS,
    'export default function TitleEditor({ allowed, id, initialTitle }:',
    '  { allowed: boolean; id: string; initialTitle: string }) {',
    GUARD,
    ...declarations.map((declaration) => `  ${declaration}`),
    `  ${PREVIEW}`,
    '  return <section>',
    '    <input aria-label="Title" value={draft} onChange={event => setDraft(event.currentTarget.value)} />',
    '    <output>{preview}</output>',
    '    <button disabled={done || draft === saved} onClick={() =>',
    '      setSaved(current => current === draft ? current : (draft || fallback))}>Save</button>',
    '  </section>;',
    '}',
  ].join('\n');
}

function estimateEditor(declarations: readonly string[]): string {
  return [
    ...IMPORTS,
    'export default function EstimateEditor({ allowed, id, initialTitle }:',
    '  { allowed: boolean; id: string; initialTitle: string }) {',
    GUARD,
    ...declarations.map((declaration) => `  ${declaration}`),
    '  const [saved] = useReactiveState(titleField);',
    `  ${ESTIMATE}`,
    '  const previous = saved;',
    '  const increment: -1 | 2 = draft !== previous ? step : -1;',
    '  return <section>',
    '    <input value={draft} onChange={event => setDraft(event.currentTarget.value)} />',
    '    <button disabled={!dirty} aria-expanded={open} onClick={() => {',
    '      setOpen(!open); setEstimate(current => current + increment);',
    '    }}>{estimate}</button>',
    '  </section>;',
    '}',
  ].join('\n');
}

describe('dependency placement across an editor with two bound fields', () => {
  const { apps, compile } = compilerApplications();

  async function comparedEditor(manualSource: string, inferredSource: string) {
    const file = `${COMPONENT}.reactive.tsx`;
    const manual = await application({ [file]: manualSource });
    const inferred = await application({ [file]: inferredSource });
    apps.push(manual, inferred);
    const original = compile(manual);
    const result = compile(inferred);

    expect(original.refusals).toStrictEqual([]);
    expect(result.refusals).toStrictEqual([]);

    const authority = output(result, inferred, AUTHORITY);
    const expected = output(original, manual, AUTHORITY);

    expect(authority.replaceAll(result.buildId, 'BUILD')).toBe(
      expected.replaceAll(original.buildId, 'BUILD'),
    );

    return { authority, client: output(result, inferred, `${COMPONENT}.client.tsx`) };
  }

  it('emits the same guarded authority program and update as a manual split', async () => {
    const { authority, client } = await comparedEditor(
      editor([TASK, PROJECT, OPEN, STEP]),
      editor([STEP, OPEN, TASK, PROJECT]),
    );

    expect(
      authority
        .split('\n')
        .filter((line) => line.includes('.where('))
        .map((line) => line.trim()),
    ).toStrictEqual([TASK, PROJECT]);
    expect(client).toContain(STEP);
    expect(client).toContain('{ step }, current => current + step');
    expect(client).not.toMatch(/@\/db|@\/schema|drizzle-orm|taskId|projectId|\.where\(/u);
    // Of `ref`, it also ran the program in Node, in the authority's render scope: `Locked` where
    // the editor is not allowed, the props `{ mode: 'fast' }`, the estimate and the title bound as
    // fields of `t1` of `todos` and `p1` of `projects`, and the update of 5 by a step of 2 as 7.
    // That run read the tables the authority kept, which went with the twentieth pull request of
    // the plan's order.
  });

  it('preserves the draft, field bindings and conditional title update across the split', async () => {
    const { authority, client } = await comparedEditor(
      titleEditor([FIELDS, DRAFT, SAVED, DONE, FALLBACK]),
      titleEditor([FALLBACK, DRAFT, FIELDS, SAVED, DONE]),
    );

    expect(authority.split('db.todos.where(')).toHaveLength(2);
    expect(authority).toContain(FIELDS);
    expect(authority).toContain("{ draft: string; fallback: 'New task' | 'Untitled' }");

    const fragments = [
      FALLBACK,
      DRAFT,
      'stateOf<States["saved"]>',
      'stateOf<States["done"]>',
      PREVIEW,
    ];
    const positions = fragments.map((fragment) => client.indexOf(fragment));

    expect(positions).not.toContain(-1);
    expect(positions).toStrictEqual(positions.toSorted((a, b) => a - b));
    expect(client).toContain(
      '{ draft, fallback }, current => current === draft ? current : (draft || fallback)',
    );
    expect(client).not.toMatch(
      /@\/db|@\/schema|drizzle-orm|db\.todos|titleField|doneField|if \(!allowed/u,
    );
    // Of `ref`, it also ran the program in Node, in the authority's render scope: `Locked` where
    // the editor is not allowed, the props `{ initialTitle: 'Initial' }`, `saved` and `done` bound
    // as the title and the completion of `t1` of `todos`, and the update, keyed by `saved`,
    // answering `Edited`, `New task` of an empty draft, and `Same` of an unchanged one. That run
    // read the tables the authority kept, which went with the twentieth pull request of the plan's
    // order.
  });

  it('keeps interleaved draft flags in React and binds two fields of one guarded row', async () => {
    const { authority, client } = await comparedEditor(
      estimateEditor([ROW, TITLE_FIELD, DRAFT, TITLE_STEP, DIRTY, OPEN]),
      estimateEditor([TITLE_STEP, DRAFT, DIRTY, ROW, OPEN, TITLE_FIELD]),
    );

    expect(authority.split('db.todos.where(')).toHaveLength(2);
    expect(authority).toContain('{ increment }: { increment: -1 | 2 }');
    expect(client).toContain('{ increment }, current => current + increment');
    expect(client).not.toMatch(
      /@\/db|@\/schema|drizzle-orm|db\.todos|titleField|row\[|if \(!allowed/u,
    );

    const positions = [
      TITLE_STEP,
      DRAFT,
      DIRTY,
      OPEN,
      'stateOf<States["saved"]>',
      'stateOf<States["estimate"]>',
      'const previous = saved;',
      'draft !== previous ? step : -1',
    ].map((fragment) => client.indexOf(fragment));

    expect(positions).not.toContain(-1);
    expect(positions).toStrictEqual(positions.toSorted((a, b) => a - b));
    // Of `ref`, it also ran the program in Node, in the authority's render scope: `Locked` where
    // the editor is not allowed, the props `{ initialTitle: 'Initial' }`, `saved` and `estimate`
    // bound as the title and the estimate of `t1` of `todos`, a throw of an empty id (`a record's
    // id`) where the editor is allowed, and the update, keyed by `estimate`, of 5 as 4 by -1 and 7
    // by 2. That run read the tables the authority kept, which went with the twentieth pull request
    // of the plan's order.
  });

  it('reports the original split when the interleaved editor cannot be placed in full', async () => {
    const files = {
      'components/observable.reactive.tsx': estimateEditor([
        TITLE_STEP,
        DRAFT,
        "const dirty = draft.trim() !== '';",
        ROW,
        OPEN,
        TITLE_FIELD,
      ]),
      'components/computed.reactive.tsx': estimateEditor([
        TITLE_STEP,
        DRAFT,
        DIRTY,
        ROW,
        OPEN,
        'const { [initialTitle]: titleField } = row;',
      ]),
    };
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.outputs.size).toBe(0);
    expect(compiled.refusals).toHaveLength(Object.keys(files).length);

    for (const [fileName, source] of Object.entries(files)) {
      expect(compiled.refusals).toContainEqual(
        expect.objectContaining({
          fileName,
          ...positionOf(source, 'step : -1;'),
          reason: expect.stringContaining('`step` is computed in the server part'),
        }),
      );
    }
  });
});
