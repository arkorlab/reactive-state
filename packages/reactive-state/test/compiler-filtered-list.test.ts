import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const row = '{ readonly id: string; readonly done: boolean; readonly title: string }';
const label =
  '<label><input type="checkbox" checked={hide} onChange={e => change(e.currentTarget.checked)} /> Hide done</label>';
const item = '<li key={item.id}>{item.title}</li>';
const list = `<ul data-testid="filtered">{visible.map(item => (${item}))}</ul>`;
const filter = 'hide ? all.filter(record => !record.done) : all';
const flag = 'const [hide, change] = useReactiveState(false);';
const listClass = 'hide ? "compact" : ""';
const source = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  `export default function FilterControls({ initial }: { initial: readonly [${row}, ${row}] }) {`,
  '  const [all] = useReactiveState(initial);',
  `  ${flag}`,
  `  const visible = ${filter};`,
  `  return <section className="filter">${label}\n    {/* retained */}\n    ${list}</section>;`,
  '}',
].join('\n');
const parentBody = [
  'const [all] = useReactiveState(localOf<States["all"]>(part, "all"));',
  '  return <FilterControls$2 value0={all} />;',
  '}',
].join('\n');

describe('a filtered keyed list in a private client component', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the authority hook in the parent and moves the local hook, filter and checkbox together', async () => {
    const renamed = source
      .replaceAll(/\ball\b/gu, 'key')
      .replaceAll(/\bhide\b/gu, 'inputs')
      .replace('useReactiveState(false)', "useReactiveState<(typeof key)[number]['done']>(false)");
    const app = await application({
      'filtered.reactive.tsx': source,
      'renamed.reactive.tsx': renamed,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const [owner, controls] = output(compiled, app, 'filtered.client.tsx').split(
      'function FilterControls$2(',
      2,
    );

    expect(owner).toContain(parentBody);
    expect(controls?.trimEnd()).toBe(
      [
        'inputs: { readonly value0: States["all"] }) {',
        '  const { value0: all } = inputs;',
        `  ${flag}`,
        `  const visible = ${filter};`,
        `  return <>${label}`,
        '    {/* retained */}',
        `    ${list}</>;`,
        '}',
      ].join('\n'),
    );
    expect(output(compiled, app, 'filtered.view.tsx')).toContain('<Client states={part.states} />');

    const alias = output(compiled, app, 'renamed.client.tsx');

    expect(alias).toContain('<FilterControls$2 value0={key} />');
    expect(alias).toContain(
      [
        'function FilterControls$2(inputs$2: { readonly value0: States["key"] }) {',
        '  const { value0: key } = inputs$2;',
        "  const [inputs, change] = useReactiveState<(typeof key)[number]['done']>(false);",
      ].join('\n'),
    );

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps a dynamic list class and its preceding aliases with the checkbox', async () => {
    const direct = variant(source, 'data-testid="filtered"', `className={${listClass}}`);
    const visible = `const visible = ${filter};`;
    const alias = 'const listClass = density;';
    const ordinary = [`const density = ${listClass};`, alias, visible].join('\n  ');
    const interleaved = [`const density: string = ${listClass};`, visible, alias].join('\n  ');
    const aliased = variant(direct, `className={${listClass}}`, 'className={listClass}');
    const app = await application({
      'direct.reactive.tsx': direct,
      'aliased.reactive.tsx': variant(aliased, visible, ordinary),
      'typed.reactive.tsx': variant(aliased, visible, interleaved),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, attribute, declarations] of [
      ['direct', `className={${listClass}}`, visible],
      ['aliased', 'className={listClass}', ordinary],
      ['typed', 'className={listClass}', interleaved],
    ] as const) {
      const [parent, child] = output(compiled, app, `${name}.client.tsx`).split(
        'function FilterControls$2(',
        2,
      );

      expect(parent).toContain(parentBody);
      expect(child).toContain(`<ul ${attribute}>`);
      expect(child).toContain(`${flag}\n  ${declarations}`);
      expect(output(compiled, app, `${name}.view.tsx`)).toContain(
        '<Client states={part.states} />',
      );
    }

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('retains the original client for an unproven filter, handler, key or list callback', async () => {
    const cases: Record<string, readonly [string, string]> = {
      writable: ['[all]', '[all, setAll]'],
      extraState: [flag, `${flag} const [other] = useReactiveState(false);`],
      sourceOrder: [
        `const [all] = useReactiveState(initial);\n  ${flag}`,
        `${flag}\n  const [all] = useReactiveState(initial);`,
      ],
      customCollection: [
        `readonly [${row}, ${row}]`,
        `readonly ${row}[] | Pick<readonly ${row}[], 'filter' | 'map'>`,
      ],
      predicate: ['!record.done', '!Boolean(record.done)'],
      optional: ['visible.map(', 'visible?.map('],
      index: ['item => (<li key={item.id}', '(item, index) => (<li key={index}'],
      extra: ['{item.title}', '{item.title} {hide ? "a" : "b"}'],
      capture: ['{item.title}', '{initial[0].title}'],
      attributeCall: ['data-testid="filtered"', 'className={hide.toString()}'],
      attributeCapture: ['data-testid="filtered"', 'className={hide ? initial[0].title : ""}'],
      listRef: ['data-testid="filtered"', `className={${listClass}} ref={() => {}}`],
      unclaimed: [flag, `${flag} const unused = ${listClass};`],
      retained: [label, label.replace('Hide done', '{visible.length}')],
      handler: ['change(e.currentTarget.checked)', 'change(!hide)'],
      label: [label, label.replace('<input', '<input ref={() => {}}')],
    };
    const files: Record<string, string> = {};
    for (const [name, [from, to]] of Object.entries(cases)) {
      files[`${name}.reactive.tsx`] = variant(source, from, to);
    }
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(files)) {
      const client = output(compiled, app, name.replace('.reactive.tsx', '.client.tsx'));

      expect(client).not.toContain('value0={all}');
      expect(client).toContain('visible');
    }
  });
});
