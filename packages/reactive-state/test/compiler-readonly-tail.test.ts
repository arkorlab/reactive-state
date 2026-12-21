import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, source, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const row = 'components/todo-row';
const link = "<Link href={projectHref(projectId, filter, id)}>{title || '無題'}</Link>";
const summary = "{' — '}{completed ? '完了' : '未完了'} / 見積もり {estimate}";
const span = "<span>{title || '無題'}</span>";
const writtenValues = summary.slice("{' — '}".length);
const titleState = 'const [title] = useReactiveState(todo.title);';
const completedState = 'const [completed] = useReactiveState(todo.completed);';
const estimateState = 'const [estimate] = useReactiveState(todo.estimate);';

function subscriptionsIn(body: string) {
  return [...body.matchAll(/const \[(\w+)\] = useReactiveState\(/gu)].map((match) => match[1]);
}

describe('a read-only text summary inside a client list item', () => {
  const { apps, compile } = compilerApplications();

  it('renders value-only summary text in one sibling position and keeps navigation in the row', async () => {
    const app = await application();
    apps.push(app);
    const compiled = compile(app);
    const owner = output(compiled, app, `${row}.client.tsx`);

    expect(compiled.refusals).toStrictEqual([]);
    expect(compiled.outputs.has(path.join(app.out, `${row}.view.tsx`))).toBe(false);
    expect(output(compiled, app, 'elements.ts')).toContain("from './components/todo-row.client'");
    expect(owner.match(/useReactiveState\(stateOf<States\["\w+"\]>/gu)).toStrictEqual([
      'useReactiveState(stateOf<States["title"]>',
      'useReactiveState(stateOf<States["completed"]>',
      'useReactiveState(stateOf<States["estimate"]>',
    ]);
    expect(owner).toContain(['<li data-todo-id={id}>', `      ${link}`].join('\n'));
    expect(owner).toContain(`<>${summary}</>`);
    expect(owner).not.toContain('ReadOnlySummary');
  });

  it('subscribes inside an intrinsic row summary in hook order and preserves its written text order', async () => {
    const intrinsic = variant(await source(`${row}.reactive.tsx`), link, span);
    const anchor = '<a href="/todos">{title || \'無題\'}</a>';
    const literalAnchor = variant(anchor, 'href="/todos"', 'href={"/todos"}');
    const reversed = variant(
      intrinsic,
      `${completedState}\n  ${estimateState}`,
      `${estimateState}\n  ${completedState}`,
    );
    const app = await application({
      'intrinsic.reactive.tsx': intrinsic,
      'anchor.reactive.tsx': variant(intrinsic, span, anchor),
      'literal-anchor.reactive.tsx': variant(intrinsic, span, literalAnchor),
      'reversed.reactive.tsx': reversed,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, prefix, fields] of [
      ['intrinsic', span, ['completed', 'estimate']],
      ['anchor', anchor, ['completed', 'estimate']],
      ['literal-anchor', literalAnchor, ['completed', 'estimate']],
      ['reversed', span, ['estimate', 'completed']],
    ] as const) {
      const [owner = '', title = '', child = ''] = output(
        compiled,
        app,
        `${name}.client.tsx`,
      ).split(/\nfunction ClientRegion(?:\$2)?\(/u, 3);
      const descriptors = [...owner.matchAll(/stateOf<States\["(\w+)"\]>/gu)];

      expect(compiled.outputs.has(path.join(app.out, `${name}.view.tsx`))).toBe(false);
      expect(owner).toContain(
        "const part = 'part' in clientInput ? clientInput.part : clientInput;",
      );
      expect(title).toContain(`return ${prefix};`);
      expect({
        descriptors: descriptors.map((match) => match[1]),
        ownerHooks: subscriptionsIn(owner),
        titleHooks: subscriptionsIn(title),
        summaryHooks: subscriptionsIn(child),
      }).toStrictEqual({
        descriptors: ['title', ...fields],
        ownerHooks: [],
        titleHooks: ['title'],
        summaryHooks: fields,
      });
      expect(owner).toContain(
        [
          '<ClientRegion input0={title} />',
          `{' — '}<ClientRegion$2 input0={${fields[0]}} input1={${fields[1]}} />`,
        ].join('\n      '),
      );
      expect(child).toContain(`return <>${writtenValues}</>;`);
    }

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('moves the longest independent subscription suffix and passes earlier summary fields as values', async () => {
    const intrinsic = variant(await source(`${row}.reactive.tsx`), link, span);
    const interleaved = variant(
      intrinsic,
      `${titleState}\n  ${completedState}`,
      `${completedState}\n  ${titleState}`,
    );
    const alias = variant(
      intrinsic,
      'useReactiveState(todo.title)',
      'useReactiveState(todo.completed)',
    );
    // Keeping title retains completed, which also retains the intervening title aliases.
    const chain = variant(
      variant(
        alias,
        completedState,
        [
          'const [subtitle] = useReactiveState(todo.title);',
          completedState,
          'const [inputs] = useReactiveState(todo.title);',
        ].join('\n  '),
      ),
      '{estimate}',
      '{subtitle} {inputs} {estimate}',
    );
    const two = variant(
      variant(
        interleaved,
        estimateState,
        `${estimateState}\n  const [other] = useReactiveState(todo.estimate);`,
      ),
      '{estimate}',
      '{other} {estimate}',
    );
    const app = await application({
      'interleaved.reactive.tsx': interleaved,
      'aliased.reactive.tsx': alias,
      'chain.reactive.tsx': chain,
      'two.reactive.tsx': two,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, retained, moved, values] of [
      ['interleaved', ['completed', 'title'], ['estimate'], ['completed']],
      [
        'chain',
        ['title', 'subtitle', 'completed', 'inputs'],
        ['estimate'],
        ['subtitle', 'completed', 'inputs'],
      ],
      ['two', ['completed', 'title'], ['estimate', 'other'], ['completed']],
    ] as const) {
      const [owner = '', child = ''] = output(compiled, app, `${name}.client.tsx`).split(
        '\nfunction ReadOnlySummary(',
        2,
      );
      const args = [
        ...values.map((key, index) => `value${String(index)}={${key}}`),
        ...moved.map((key, index) => `input${String(index)}={${key}}`),
      ];

      expect(subscriptionsIn(owner)).toStrictEqual(retained);
      expect(subscriptionsIn(child)).toStrictEqual(moved);
      expect(
        [...owner.matchAll(/stateOf<States\["(\w+)"\]>/gu)].map((match) => match[1]),
      ).toStrictEqual([...retained, ...moved]);
      expect(owner).toContain(`<ReadOnlySummary ${args.join(' ')} />`);
    }

    // The two values of one column subscribe in one unit, and the estimate in another beside it.
    const [parent = '', values = '', last = ''] = output(compiled, app, 'aliased.client.tsx').split(
      /\nfunction ClientRegion(?:\$2)?\(/u,
      3,
    );

    expect(parent).toContain(
      '<ClientRegion input0={title} input1={completed} /><ClientRegion$2 input0={estimate} />',
    );
    expect([parent, values, last].map((unit) => subscriptionsIn(unit))).toStrictEqual([
      [],
      ['title', 'completed'],
      ['estimate'],
    ]);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps subscriptions in the parent when the row, prefix or declaration order depends on them', async () => {
    const intrinsic = variant(await source(`${row}.reactive.tsx`), link, span);
    const cases = {
      'effectful-root': variant(intrinsic, 'data-todo-id={id}', 'data-todo-id={id.toUpperCase()}'),
      'shared-root': variant(intrinsic, 'data-todo-id={id}', 'data-todo-id={estimate}'),
      'prefix-helper': variant(intrinsic, span, link.replaceAll('Link', 'a')),
      'same-column': variant(
        intrinsic,
        'useReactiveState(todo.title)',
        'useReactiveState(todo.estimate)',
      ),
      'shared-prefix': variant(intrinsic, span, '<span>{title} {estimate}</span>'),
      'type-read': variant(intrinsic, span, '<span>{title as string | typeof estimate}</span>'),
      'retained-last': variant(
        intrinsic,
        `${titleState}\n  ${completedState}\n  ${estimateState}`,
        `${completedState}\n  ${estimateState}\n  ${titleState}`,
      ),
    };
    const app = await application({
      ...Object.fromEntries(
        Object.entries(cases).map(([name, text]) => [`${name}.reactive.tsx`, text]),
      ),
      'dynamic-anchor.reactive.tsx': variant(intrinsic, span, '<a href={id}>{title}</a>'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(cases)) {
      const owner = output(compiled, app, `${name}.client.tsx`);

      expect(owner.match(/useReactiveState\(stateOf<States\["\w+"\]>/gu)).toHaveLength(3);
      expect(owner).not.toMatch(/function (?:ReadOnlySummary|ClientRegion)/u);
    }

    // An attribute of a prop alone keeps the title where it is, and the values subscribe apart.
    const [anchor = '', child = ''] = output(compiled, app, 'dynamic-anchor.client.tsx').split(
      '\nfunction ClientRegion(',
      2,
    );

    expect(subscriptionsIn(anchor)).toStrictEqual(['title']);
    expect(anchor).toContain("{' — '}<ClientRegion input0={completed} input1={estimate} />");
    expect(subscriptionsIn(child)).toStrictEqual(['completed', 'estimate']);
  });

  it('preserves exact text, JSX comments and reserved names in both summary shapes', async () => {
    const original = await source(`${row}.reactive.tsx`);
    const renamed = variant(original, 'function TodoRow(', 'function ReadOnlySummary(')
      .replaceAll('completed', 'key')
      .replace('todo.key', 'todo.completed')
      .replaceAll('estimate', 'ref')
      .replace('todo.ref', 'todo.estimate');
    const spaced = "{' — '}{key ? '完了' : '未完了'} {/* between */} &amp; {ref} ";
    const named = variant(
      renamed,
      summary.replace('completed', 'key').replace('estimate', 'ref'),
      spaced,
    );
    const app = await application({
      'app/api/types.ts': [
        "export type SourceRow = typeof import('../../free.reactive.tsx').default;",
        'declare global { const ReadOnlySummary: string | undefined; }',
      ].join('\n'),
      'free.reactive.tsx': variant(
        original,
        'href={projectHref(projectId, filter, id)}',
        "href={typeof ReadOnlySummary === 'string' ? ReadOnlySummary : projectHref(projectId, filter, id)}",
      ),
      'named.reactive.tsx': named,
      'subscribed.reactive.tsx': variant(named, link, span),
    });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, 'named.client.tsx');
    const free = output(compiled, app, 'free.client.tsx');
    const subscribed = output(compiled, app, 'subscribed.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(client).toContain(`<>${spaced.trimEnd()}`);
    expect(client).not.toContain('ReadOnlySummary$2');
    expect(free).toContain("typeof ReadOnlySummary === 'string' ? ReadOnlySummary : projectHref");
    expect(free).not.toContain('function ReadOnlySummary');
    expect(subscribed).toContain("{' — '}<ClientRegion$2 input0={key} input1={ref} /> ");
    expect(subscribed).toContain(`<>${spaced.slice("{' — '}".length).trimEnd()}</>`);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('registers the row for props and states and keeps its public full-part import', async () => {
    const original = await source(`${row}.reactive.tsx`);
    const href = 'projectHref(projectId, filter, id)';
    const changed = {
      'inline-hook': [
        "import { useId } from 'react';",
        variant(original, 'data-todo-id={id}', 'data-todo-id={id} id={useId()}'),
      ].join('\n'),
      arguments: variant(
        original,
        href,
        `(function(url: string){return arguments.length ? url : ''})(${href})`,
      ),
      part: variant(original, href, `((part: string) => part)(${href})`),
      suppressed: variant(original, '  const user =', '  // @ts-ignore\n  const user ='),
      unused: variant(original, href, '"/tasks"').replace('data-todo-id={id}', 'className="row"'),
    };
    const app = await application({
      ...Object.fromEntries(
        Object.entries(changed).map(([name, text]) => [`${name}.reactive.tsx`, text]),
      ),
      'named-input.reactive.tsx': original.replaceAll(/\bfilter\b/gu, 'clientInput'),
    });
    apps.push(app);
    const compiled = compile(app);
    const elements = output(compiled, app, 'elements.ts');

    expect(compiled.refusals).toStrictEqual([]);
    expect(elements).toContain('propsStateClients: {');
    expect(elements).toContain(`from './${row}.client.tsx'`);
    expect(output(compiled, app, 'named-input.client.tsx')).toContain(
      'function TodoRow(clientInput$2:',
    );

    for (const name of Object.keys(changed)) {
      const client = output(compiled, app, `${name}.client.tsx`);

      expect(elements).not.toContain(`from './${name}.client.tsx'`);
      expect(client).toContain('function TodoRow({ part }: ClientPartProps)');
      expect(client).toContain(`<>${summary}</>`);
    }

    writeOutputs(compiled.outputs, app.out);
    await writeFile(
      path.join(app.out, `${row}.client.ts`),
      [
        "import type { ClientPartProps } from '@arkorlab/reactive-state/react';",
        "export default function Override({ part }: ClientPartProps) { return part.slots['label']; }",
      ].join('\n'),
    );
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps the full return for shared fields, effects, unsafe markup or an unsupported tail', async () => {
    const original = await source(`${row}.reactive.tsx`);
    const cases: Record<string, readonly [string, string]> = {
      shared: [link, link.replace('title ||', 'estimate ||')],
      setter: ['[completed] =', '[completed, setCompleted] ='],
      local: ['useReactiveState(todo.estimate)', 'useReactiveState(0)'],
      computed: ['{estimate}', '{Math.abs(estimate)}'],
      nested: ['{estimate}', '<span>{estimate}</span>'],
      prop: ['{estimate}', '{id} {estimate}'],
      single: ['{estimate}', '{completed}'],
      retained: ['return (', 'const observe = Date.now();\n  return ('],
      lexical: ["title || '無題'", "title || String(eval('typeof ReadOnlySummary'))"],
      form: [link, '<input value={title} readOnly />'],
      keyed: ['<Link href=', '<Link key={id} href='],
      conditional: [link, `{title && ${link}}`],
    };
    const files: Record<string, string> = {};
    for (const [name, [from, to]] of Object.entries(cases)) {
      files[`${name}.reactive.tsx`] = variant(original, from, to);
    }
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(cases)) {
      const client = output(compiled, app, `${name}.client.tsx`);

      expect(client).not.toContain('function ReadOnlySummary');
      expect(client).not.toContain("<>{' — '}");
    }
  });
});
