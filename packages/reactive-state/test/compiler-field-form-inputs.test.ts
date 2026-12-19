import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  application,
  output,
  source,
  variant,
  variantApplication,
} from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const id = 'components/publication-settings';
const prop = 'props={part.props} states={part.states}';
const actions = ['publishBoard', 'withdrawBoard'];

vi.setConfig({ testTimeout: 60_000 });

describe('the inputs of a field editor with bound Server Action forms', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the project actions and links outside the subscribing field owner', async () => {
    const app = await application();
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, `${id}.client.tsx`);
    const [owner, fields] = client.split('\nfunction PublicationFields(', 2);

    expect(compiled.refusals).toStrictEqual([]);
    expect(fields).toBeDefined();
    expect(owner).not.toMatch(/\buseReactiveState\(/u);
    expect(
      owner?.match(/\.bind\(null, projectId\)|encodeURIComponent\(projectId\)/gu),
    ).toHaveLength(4);
    expect(fields?.match(/stateOf<States\["\w+"\]>/gu)).toStrictEqual([
      'stateOf<States["title"]>',
      'stateOf<States["published"]>',
      'stateOf<States["internalNote"]>',
    ]);
    expect(fields?.match(/<TextInput\b/gu)).toHaveLength(2);
    expect(fields).toContain('data-testid="publication-state"');
  });

  it.each(['base', 'v4-middleware'])(
    'passes both existing maps to the %s publication editor',
    async (name) => {
      const app = await variantApplication(name === 'base' ? [] : [name]);
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.refusals).toStrictEqual([]);

      const view = output(compiled, app, `${id}.view.tsx`);
      const client = output(compiled, app, `${id}.client.tsx`);
      const authority = output(compiled, app, `${id}.authority.mts`);
      const stubs = output(compiled, app, 'actions/publication.ts');

      expect(
        view
          .split('\n')
          .filter((line) => line.includes('<Client '))
          .map((line) => line.trim()),
      ).toStrictEqual([`<Client ${prop} />`]);
      expect(client).toContain('const { projectId } = part.props');
      expect(client.match(/stateOf<States\["\w+"\]>/gu)).toStrictEqual([
        'stateOf<States["title"]>',
        'stateOf<States["published"]>',
        'stateOf<States["internalNote"]>',
      ]);
      expect(
        client
          .split('\n')
          .filter((line) => line.includes('<form action='))
          .map((line) => line.trim()),
      ).toStrictEqual(actions.map((action) => `<form action={${action}.bind(null, projectId)}>`));
      expect(
        actions.map((action) => {
          return stubs.includes(
            `operate("actions/publication", "${action}", args, "${compiled.buildId}")`,
          );
        }),
      ).toStrictEqual([true, true]);
      expect(client.match(/encodeURIComponent\(projectId\)/gu)).toHaveLength(2);
      expect(authority.includes('await assertOwnsProject(user, projectId)')).toBe(name === 'base');
    },
  );

  it('keeps projected inputs when the field and action groups cannot be separated', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const boardLink = `      <p><a href={\`/boards/\${encodeURIComponent(projectId)}\`}>公開ボードを開く</a></p>`;
    const editLink = `      <p><a href={\`/projects/\${encodeURIComponent(projectId)}\`}>編集画面へ戻る</a></p>`;
    const titleControl =
      '<TextInput aria-label="プロジェクト名" value={title} onChange={setTitle} />';
    const marker = '<Marker value={published} />';
    const publishForm = '<form action={publishBoard.bind(null, projectId)}>';
    const guardedForm = ['{/* c8 ignore next */}', publishForm].join('\n      ');
    const files = {
      'crossed.reactive.tsx': variant(
        variant(
          original,
          'value={title} onChange={setTitle}',
          'value={title} onChange={setInternalNote}',
        ),
        'value={internalNote} onChange={setInternalNote}',
        'value={internalNote} onChange={setTitle}',
      ),
      'suffix-field.reactive.tsx': variant(
        original,
        '<button type="submit">公開する</button>',
        '<button type="submit">{published ? "公開" : "非公開"}</button>',
      ),
      'interleaved.reactive.tsx': variant(
        variant(original, boardLink, ''),
        '      <label>\n        非公開の内部メモ',
        `${boardLink}\n      <label>\n        非公開の内部メモ`,
      ),
      'imported.reactive.tsx': variant(
        `import Marker from '@/marker';\n${original}`,
        titleControl,
        `${marker}${titleControl}`,
      ),
      'typed-prefix.reactive.tsx': variant(
        original,
        'String(published)',
        'String<typeof projectId>(published)',
      ),
      'intrinsic.reactive.tsx': variant(
        variant(
          original,
          "import { TextInput } from '@/ui';",
          "import { TextInput, TextInput as textarea } from '@/ui';",
        ),
        '<button type="submit">公開する</button>',
        '<button type="submit">公開する</button><textarea>seed</textarea>',
      ),
      'coverage-directive.reactive.tsx': variant(original, publishForm, guardedForm),
      'no-links.reactive.tsx': variant(variant(original, boardLink, ''), editLink, ''),
    };
    const app = await application({
      ...files,
      'commented.reactive.tsx': variant(
        original,
        publishForm,
        ['{/* Publish the current project. */}', publishForm].join('\n      '),
      ),
      'directive.reactive.tsx': variant(original, '  return (', '  // @ts-ignore\n  return ('),
      'app/api/string-constructor.d.ts':
        'export {}; declare global { interface StringConstructor { <T extends string>(value: boolean): T; } }',
      'marker.tsx':
        "'use client'; export default function Marker({ value }: { value: boolean }) { return <span>{String(value)}</span>; }",
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    expect(compiled.outputs.has(path.join(app.out, 'directive.view.tsx'))).toBe(false);
    expect(output(compiled, app, 'directive.client.tsx')).not.toContain('useMemo');

    for (const file of Object.keys(files)) {
      const name = file.replace('.reactive.tsx', '');

      expect(output(compiled, app, `${name}.view.tsx`)).toContain(`<Client ${prop} />`);
      expect(output(compiled, app, `${name}.client.tsx`)).not.toMatch(
        /function PublicationFields\(|useMemo/u,
      );
    }

    expect(output(compiled, app, 'coverage-directive.client.tsx')).toContain(guardedForm);
    expect(output(compiled, app, 'commented.client.tsx')).toContain('function PublicationFields(');
  });

  it('retains the projected editor when React resolves to an application module', async () => {
    const app = await application({
      'other-react.ts': 'export const useMemo = () => null;',
      // The unrelated hub uses React's Suspense, which a module alias intentionally disables.
      'components/hub-contents.reactive.tsx':
        'export default function HubContents({ projectId }: { projectId: string }) { return <main>{projectId}</main>; }',
    });
    apps.push(app);
    const config = await readFile(app.tsconfig, 'utf8');
    await writeFile(
      app.tsconfig,
      variant(config, '"paths": {', '"paths": { "react": ["./src/other-react"],'),
    );
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, `${id}.view.tsx`)).toContain(`<Client ${prop} />`);
    expect(output(compiled, app, `${id}.client.tsx`)).not.toContain('useMemo');
  });

  it('keeps the full input for other origins, owners and action bindings', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const examples: Record<string, readonly [string, string]> = {
      otherDatabase: ["import { db } from '@/db';", "import { db } from '@/other-db';"],
      local: ['useReactiveState(project.title)', 'useReactiveState(projectId)'],
      snapshot: ['useReactiveState(project.title)', 'useReactiveState(user.id)'],
      opaque: ['String(published)', 'JSON.stringify(published)'],
      typedArm: [
        "published ? '公開' : '非公開'",
        "published ? ('公開' satisfies typeof projectId) : '非公開'",
      ],
      action: ['publishBoard.bind(null, projectId)', 'publishBoard.bind(null, projectId.trim())'],
      effect: ['  return (', '  const observed = Date.now();\n  return ('],
      lexical: [
        'assertOwnsProject(user, projectId)',
        'assertOwnsProject(user, (function (value: string) { return arguments.length ? value : ""; })(projectId))',
      ],
      spread: [
        '<TextInput aria-label="プロジェクト名"',
        '<TextInput {...{ title: projectId }} aria-label="プロジェクト名"',
      ],
    };
    const files: Record<string, string> = {
      'occupied.reactive.tsx': original,
      'collision.reactive.tsx': variant(
        original.replaceAll('setInternalNote', 'useFieldSuffix'),
        'async function PublicationSettings(',
        'async function PublicationFields(',
      ),
      'other-db.ts': "import 'server-only'; export { db } from './db';",
      'one-form.reactive.tsx': variant(
        original,
        [
          '      <form action={withdrawBoard.bind(null, projectId)}>',
          '        <button type="submit">公開を取り消す</button>',
          '      </form>',
        ].join('\n'),
        '',
      ),
    };
    for (const [name, [from, to]] of Object.entries(examples)) {
      files[`${name}.reactive.tsx`] = variant(original, from, to);
    }
    const app = await application(files);
    apps.push(app);
    await mkdir(app.out, { recursive: true });
    await writeFile(path.join(app.out, 'occupied.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(examples)) {
      expect(output(compiled, app, `${name}.view.tsx`)).toContain('<Client part={part} />');
      expect(output(compiled, app, `${name}.client.tsx`)).toContain('{ part }: ClientPartProps');
    }

    const collision = output(compiled, app, 'collision.client.tsx');

    expect(
      collision.match(/(?:useMemo as useFieldSuffix|function PublicationFields)\$2/gu),
    ).toStrictEqual(['useMemo as useFieldSuffix$2', 'function PublicationFields$2']);
    expect(output(compiled, app, 'one-form.view.tsx')).toContain(`<Client ${prop} />`);
    expect(output(compiled, app, 'one-form.client.tsx')).toContain('function PublicationFields(');
    expect(compiled.outputs.has(path.join(app.out, 'occupied.view.tsx'))).toBe(false);
    expect(output(compiled, app, 'occupied.client.tsx')).toContain('{ part }: ClientPartProps');
  });
});
