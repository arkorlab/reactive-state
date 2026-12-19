import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, source, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const id = 'components/todo-readonly';
const heading = "<h3>{title || '無題'}</h3>";
const details = "<p>{completed ? '完了' : '未完了'} / 見積もり {estimate}</p>";
const caption = '<p>閲覧のみ</p>';
const range = `${heading}\n      ${details}`;
const privateHeading = '<ClientRegion input0={title} />';
const privateDetails = '<p><ClientRegion$2 input0={completed} input1={estimate} /></p>';
const values = details.slice('<p>'.length, -'</p>'.length);

/** The title's subscription, run by the registered client itself. */
const titleInOwner = 'const [title] = useReactiveState(stateOf<States["title"]>(part, "title"));';

/** `jsx` with the heading, and the paragraph's values, each rendered by a unit of its own. */
function inUnits(jsx: string): string {
  return jsx.replace(heading, () => privateHeading).replace(details, () => privateDetails);
}

/** What `client` declares, from its default export on. */
function declaredIn(client: string): string {
  return client.slice(client.indexOf('export default function ')).trimEnd();
}

describe('a private read-only heading in an existing client component', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the fixture’s authorization, client reference and original state lookup order', async () => {
    const app = await application();
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, `${id}.client.tsx`);
    const view = output(compiled, app, `${id}.view.tsx`);
    const authority = output(compiled, app, `${id}.authority.mts`);
    const [owner, child] = client.split('\nfunction ClientRegion', 2);

    expect(compiled.refusals).toStrictEqual([]);
    expect(authority).toMatch(
      /await requireUser\(\);\s+await assertCanReadTodo\(user, projectId, id\);/u,
    );
    expect(view.match(/<Client states=\{part.states\} \/>/gu)).toHaveLength(1);
    expect(view).not.toContain('ClientRegion');
    expect(client.match(/stateOf<States\["(?:title|completed|estimate)"\]>/gu)).toStrictEqual([
      'stateOf<States["title"]>',
      'stateOf<States["completed"]>',
      'stateOf<States["estimate"]>',
    ]);
    expect(owner).toContain('const title = stateOf<States["title"]>(part, "title");');
    expect(owner).toContain(privateHeading);
    expect(child?.split('\n', 3)).toStrictEqual([
      expect.stringContaining('readonly input0: StateInput<States["title"]>'),
      expect.stringContaining('const [title] = useReactiveState(inputs.input0)'),
      expect.stringContaining(heading),
    ]);
  });

  it('gives the heading and the paragraph today’s children in a build that does not prove React’s runtime', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const completed = 'const [completed] = useReactiveState(todo.completed);';
    const estimate = 'const [estimate] = useReactiveState(todo.estimate);';
    const reserved = variant(original, `${completed}\n  ${estimate}`, `${estimate}\n  ${completed}`)
      .replace('function TodoReadOnly(', 'function ReadOnlyParagraph(')
      .replace('[estimate]', '[inputs]')
      .replace('[completed]', '[key]')
      .replace(details, '<p>{key ? "Done" : "Open"} {inputs} {inputs}</p>');
    const collision = variant(
      variant(original, 'function TodoReadOnly(', 'function ReadOnlyHeading('),
      '[title] =',
      '[inputs] =',
    );
    const whole = `<section>\n      ${range}\n      ${caption}\n    </section>`;
    const app = await application({
      '../next.config.mjs': 'export default {};\n',
      'collision.reactive.tsx': variant(collision, heading, '<h3>{inputs}</h3>'),
      'reserved.reactive.tsx': reserved,
      'section.reactive.tsx': variant(original, whole, `<section>${range}</section>`),
    });
    apps.push(app);
    const compiled = compile(app);
    const clientOf = (name: string): string => output(compiled, app, `${name}.client.tsx`);
    const descriptors = [
      '  const title = stateOf<States["title"]>(part, "title");',
      '  const completed = stateOf<States["completed"]>(part, "completed");',
      '  const estimate = stateOf<States["estimate"]>(part, "estimate");',
    ];
    const made =
      '<ReadOnlyHeading input0={title} />\n      <ReadOnlyParagraph input0={completed} input1={estimate} />';
    const children = [
      '',
      'function ReadOnlyHeading(inputs: { readonly input0: StateInput<States["title"]> }) {',
      '  const [title] = useReactiveState(inputs.input0);',
      `  return ${heading};`,
      '}',
      '',
      'function ReadOnlyParagraph(inputs: { readonly input0: StateInput<States["completed"]>; readonly input1: StateInput<States["estimate"]> }) {',
      '  const [completed] = useReactiveState(inputs.input0);',
      '  const [estimate] = useReactiveState(inputs.input1);',
      `  return ${details};`,
      '}',
    ];

    expect(compiled.refusals).toStrictEqual([]);
    expect(declaredIn(clientOf(id))).toBe(
      [
        "export default function TodoReadOnly(part: { readonly states: ClientPartProps['part']['states'] }) {",
        ...descriptors,
        `  return <>${made}</>;`,
        '}',
        ...children,
      ].join('\n'),
    );
    // Of a return the client renders whole, the host hands the registered client the part.
    expect(declaredIn(clientOf('section'))).toBe(
      [
        'export default function TodoReadOnly({ part }: ClientPartProps) {',
        ...descriptors,
        '',
        '  return (',
        `    <section>${made}</section>`,
        '  );',
        '}',
        ...children,
      ].join('\n'),
    );
    expect(declaredIn(clientOf('reserved'))).toContain(
      [
        'function ReadOnlyParagraph$2(inputs$2: { readonly input0: StateInput<States["inputs"]>; readonly input1: StateInput<States["key"]> }) {',
        '  const [inputs] = useReactiveState(inputs$2.input0);',
        '  const [key] = useReactiveState(inputs$2.input1);',
        '  return <p>{key ? "Done" : "Open"} {inputs} {inputs}</p>;',
      ].join('\n'),
    );
    expect(declaredIn(clientOf('collision'))).toContain(
      [
        'function ReadOnlyHeading$2(inputs$2: { readonly input0: StateInput<States["inputs"]> }) {',
        '  const [inputs] = useReactiveState(inputs$2.input0);',
        '  return <h3>{inputs}</h3>;',
      ].join('\n'),
    );

    const clients = [id, 'reserved', 'collision', 'section'].map((name) => {
      const view = compiled.outputs.get(path.join(app.out, `${name}.view.tsx`)) ?? '';
      return view.split('\n').filter((line) => line.includes('<Client '));
    });

    expect(clients).toStrictEqual([
      ['      <Client states={part.states} />'],
      ['      <Client states={part.states} />'],
      ['      <Client states={part.states} />'],
      [],
    ]);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('subscribes to the paragraph inputs in declaration order, including reserved and repeated names', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const completed = 'const [completed] = useReactiveState(todo.completed);';
    const estimate = 'const [estimate] = useReactiveState(todo.estimate);';
    const reversed = variant(
      original,
      `${completed}\n  ${estimate}`,
      `${estimate}\n  ${completed}`,
    );
    const reserved = reversed
      .replace('function TodoReadOnly(', 'function ClientRegion(')
      .replace('[estimate]', '[inputs]')
      .replace('[completed]', '[key]')
      .replace(details, '<p>{key ? "Done" : "Open"} {inputs} {inputs}</p>');
    const app = await application({ 'reserved.reactive.tsx': reserved });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, `${id}.client.tsx`);
    const owner = client.split('\nfunction ClientRegion(', 1)[0];
    const paragraph = client.split('\nfunction ClientRegion$2(', 2)[1];
    const named = output(compiled, app, 'reserved.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(owner).toContain(privateDetails);
    expect(owner).not.toContain(' = useReactiveState(');
    expect(
      paragraph?.match(/const \[\w+\] = useReactiveState\(inputs\.input\d\);/gu),
    ).toStrictEqual([
      'const [completed] = useReactiveState(inputs.input0);',
      'const [estimate] = useReactiveState(inputs.input1);',
    ]);
    expect(paragraph).toContain(`return <>${values}</>;`);
    expect(named).toContain('<p><ClientRegion$3 input0={inputs} input1={key} /></p>');
    expect(named).toContain(
      [
        '  const [inputs] = useReactiveState(inputs$2.input0);',
        '  const [key] = useReactiveState(inputs$2.input1);',
        '  return <>{key ? "Done" : "Open"} {inputs} {inputs}</>;',
      ].join('\n'),
    );

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('isolates an inert span displaying an independent field and retains shared or referenced displays', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const display = '<span className="title">{title || "Untitled"}</span>';
    const separate = variant(original, heading, display);
    const shared = variant(separate, details, '<p>{title} {completed} {estimate}</p>');
    const referenced = variant(separate, 'className="title"', 'ref={() => {}}');
    const app = await application({
      'display.reactive.tsx': separate,
      'shared.reactive.tsx': shared,
      'referenced.reactive.tsx': referenced,
      'alias.reactive.tsx': variant(
        separate,
        'useReactiveState(todo.estimate)',
        'useReactiveState(todo.title)',
      ),
      'uncertain.reactive.tsx': variant(
        separate,
        'useReactiveState(todo.estimate)',
        'useReactiveState(id === "first" ? todo.title : todo.estimate)',
      ),
    });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, 'display.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(client).toContain(privateHeading);
    expect(client).toContain(`return ${display};`);
    expect(client).toContain(privateDetails);
    expect(output(compiled, app, 'display.view.tsx')).toContain('<Client states={part.states} />');

    for (const name of ['shared', 'referenced', 'alias', 'uncertain']) {
      expect(output(compiled, app, `${name}.client.tsx`)).toContain(titleInOwner);
    }
  });

  it('gives disjoint paragraphs fresh names and reads each descriptor in declaration order', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const named = original
      .replace('function TodoReadOnly(', 'function ClientRegion(')
      .replace('[estimate]', '[inputs]')
      .replace('[completed]', '[key]');
    const split = variant(named, details, '<p>{inputs} {inputs}</p><p>{key ? "Done" : "Open"}</p>');
    const app = await application({ 'split.reactive.tsx': split });
    apps.push(app);
    const compiled = compile(app);
    const separate = output(compiled, app, 'split.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(separate).toContain(
      '<p><ClientRegion$3 input0={inputs} /></p><ClientRegion$4 input0={key} />',
    );
    expect(
      separate.match(/const \[inputs\] = useReactiveState\(inputs\$2\.input0\);/gu),
    ).toHaveLength(1);
    expect(separate.match(/const \w+ = stateOf/gu)).toStrictEqual([
      'const title = stateOf',
      'const key = stateOf',
      'const inputs = stateOf',
    ]);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('extracts the heading when a caption outside the client owns a string prop', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const withCaption = variant(original, caption, '<p>閲覧のみ {id}</p>');
    const app = await application({
      'caption.reactive.tsx': withCaption,
      'retained.reactive.tsx': variant(withCaption, '{estimate}</p>', '{estimate} {id}</p>'),
      'arguments.reactive.tsx': variant(
        original,
        'assertCanReadTodo(user, projectId, id)',
        'assertCanReadTodo(user, projectId, (function (value: string) { return arguments.length ? value : ""; })(id))',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals.map((refusal) => refusal.message)).toStrictEqual([]);

    const view = output(compiled, app, 'caption.view.tsx');
    const client = output(compiled, app, 'caption.client.tsx');
    const [owner, child] = client.split('\nfunction ClientRegion', 2);
    const retained = output(compiled, app, 'retained.client.tsx');
    const viewReferences = [view, output(compiled, app, 'arguments.view.tsx')].map((code) => {
      const references = code.split('\n').filter((line) => line.includes('<Client '));
      return references.map((line) => line.trim());
    });

    expect(viewReferences).toStrictEqual([
      ['<Client states={part.states} />'],
      ['<Client part={part} />'],
    ]);
    expect(view).toContain('<p>閲覧のみ {part.props["id"] as string}</p>');
    expect(client).not.toContain('part.props');
    expect(owner).toContain(privateHeading);
    expect(child?.match(/useReactiveState\(inputs\.input0\)/gu)).toHaveLength(1);
    expect(retained).toContain(privateDetails.replace('</p>', ' {id}</p>'));
    expect(retained).toContain('part.props');
  });

  it('keeps the order of a heading and state-bearing paragraphs with literal attributes', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const titled = '<h3 className="title" aria-label="A &amp; B" data-id="title">{title}</h3>';
    const status = `<p role="status">{completed ? '完了' : '未完了'}</p>`;
    const estimate = '<p id="estimate">見積もり {estimate}</p>';
    const comment = '{/* retained order */}';
    const cases = {
      first: [titled, status, estimate],
      middle: [status, comment, titled, '<p>Static</p>', estimate],
      last: [status, estimate, titled],
    };
    // What the owner returns of each, around the region that reads its state.
    const inRegion = new Map([
      [estimate, '<p id="estimate"><ClientRegion input0={estimate} /></p>'],
      [status, '<ClientRegion input0={completed} />'],
      [titled, '<ClientRegion input0={title} />'],
    ]);
    const files: Record<string, string> = {};
    for (const [name, children] of Object.entries(cases)) {
      files[`${name}.reactive.tsx`] = variant(original, range, children.join('\n      '));
    }
    const shared = "<p>{estimate} {completed ? 'Done' : 'Open'}</p>";
    const extra = 'const [another] = useReactiveState(todo.estimate);';
    const moreStates = variant(original, '  return (', `  ${extra}\n  return (`);
    const app = await application({
      ...files,
      'shared.reactive.tsx': variant(original, range, [titled, shared, estimate].join('\n      ')),
      'three.reactive.tsx': variant(
        moreStates,
        range,
        [titled, status, estimate, '<p>{another}</p>'].join('\n      '),
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, children] of Object.entries(cases)) {
      const client = output(compiled, app, `${name}.client.tsx`);
      const regions = children.filter((child) => inRegion.has(child));
      const kept = children.map((child) => {
        const at = regions.indexOf(child);
        const unit = at === 0 ? 'ClientRegion' : `ClientRegion$${String(at + 1)}`;
        return inRegion.get(child)?.replace('ClientRegion', () => unit) ?? child;
      });

      expect(client).toContain(`return <>${kept.join('\n      ')}</>;`);

      for (const element of [titled, status, '<>見積もり {estimate}</>']) {
        expect(client).toContain(`return ${element};`);
      }

      expect(output(compiled, app, `${name}.view.tsx`)).toContain(
        '<Client states={part.states} />',
      );
    }
    for (const file of ['shared', 'three']) {
      const client = output(compiled, app, `${file}.client.tsx`);

      expect(client).toContain('<ReadOnlyHeading input0={title} />');
      expect(client).toContain('const [estimate] = useReactiveState(');
      expect(client).not.toContain('function ReadOnlyParagraph');
    }
  });

  it('keeps paragraph subscriptions together unless the server part ends with a row of distinct fields', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const separate = variant(original, details, '<p>{completed}</p><p>{estimate}</p>');
    const input = 'useReactiveState(todo.estimate)';
    const guard = '  await assertCanReadTodo(user, projectId, id);\n';
    const sameParagraph = variant(
      separate,
      '  return (',
      `  const [another] = ${input};\n  return (`,
    );
    const app = await application({
      'aliased.reactive.tsx': variant(separate, input, 'useReactiveState(todo.completed)'),
      'later-guard.reactive.tsx': variant(
        separate.replace(guard, ''),
        '  const [title]',
        `${guard}  const [title]`,
      ),
      'heading-alias.reactive.tsx': variant(separate, input, 'useReactiveState(todo.title)'),
      'conditional.reactive.tsx': variant(
        separate,
        input,
        'useReactiveState(id === "first" ? todo.completed : todo.estimate)',
      ),
      'single.reactive.tsx': variant(original, input, 'useReactiveState(todo.completed)'),
      'same-paragraph.reactive.tsx': variant(
        sameParagraph,
        '<p>{estimate}</p>',
        '<p>{estimate} {another}</p>',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const file of ['aliased', 'heading-alias', 'conditional', 'later-guard']) {
      const client = output(compiled, app, `${file}.client.tsx`);

      expect(client).toContain('<ReadOnlyHeading input0={title} />');
      expect(client).toContain('const [estimate] = useReactiveState(');
      expect(client).not.toContain('function ReadOnlyParagraph');
    }
    const single = output(compiled, app, 'single.client.tsx');
    const within = output(compiled, app, 'same-paragraph.client.tsx');

    expect(single).toContain(privateDetails);
    expect(within).toContain('<p><ClientRegion$3 input0={estimate} input1={another} /></p>');
  });

  it('splits a whole section, div or Fragment inside its existing registered client', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const shape = `<section>\n      ${range}\n      ${caption}\n    </section>`;
    const roots = {
      section: `<section>${range}</section>`,
      div: `<div>${range}</div>`,
      fragment: `<>${range}</>`,
    };
    const files: Record<string, string> = { 'collision.reactive.tsx': original };
    for (const [name, jsx] of Object.entries(roots)) {
      files[`${name}.reactive.tsx`] = variant(original, shape, jsx);
    }
    const app = await application(files);
    apps.push(app);
    await mkdir(app.out, { recursive: true });
    await writeFile(path.join(app.out, 'div.view.tsx'), 'export default 1;');
    await writeFile(path.join(app.out, 'collision.view.tsx'), 'export default 1;');
    const compiled = compile(app);
    const registry = output(compiled, app, 'elements.ts');

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, jsx] of Object.entries(roots)) {
      const client = output(compiled, app, `${name}.client.tsx`);

      expect(client).toContain('{ part }: ClientPartProps');
      expect(client).toContain(inUnits(jsx));
      expect(client).toContain(`return ${heading};`);
      expect(compiled.outputs.has(path.join(app.out, `${name}.view.tsx`))).toBe(false);
      expect(registry).toContain(`from './${name}.client'`);
    }
    const fallback = output(compiled, app, 'collision.client.tsx');

    // A view of the application's own at the path leaves the whole return to the client.
    expect(fallback).toContain(inUnits(shape));
  });

  it('splits under any host and dynamic attributes, and keeps the original hook and root of a directive', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const noCaption = variant(original, `\n      ${caption}`, '');
    const files = {
      'main.reactive.tsx': noCaption.replaceAll('section>', 'main>'),
      'dynamic.reactive.tsx': variant(noCaption, '<section>', '<section title={id}>'),
      'keyed.reactive.tsx': variant(noCaption, '<section>', '<section key="record">'),
      'directive.reactive.tsx': variant(noCaption, '  return (', '  // @ts-ignore\n  return ('),
    };
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const directive = output(compiled, app, 'directive.client.tsx');

    expect(directive).toContain('useReactiveState(stateOf<States["title"]>(part, "title"))');
    expect(directive).toContain(range);

    for (const name of ['main', 'dynamic', 'keyed']) {
      expect(output(compiled, app, `${name}.client.tsx`)).toContain(inUnits(range));
    }

    // The view holds the `main` of no attribute; of the others the host renders the client.
    expect(output(compiled, app, 'main.view.tsx')).toMatch(/<main>\s*<Client /u);
    expect(
      ['directive', 'dynamic', 'keyed'].filter((name) =>
        compiled.outputs.has(path.join(app.out, `${name}.view.tsx`)),
      ),
    ).toStrictEqual([]);
  });

  it('extracts direct and fallback text at all six heading levels and type-checks colliding names', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const headings: Record<string, string> = {};
    const expressions = Object.entries({ direct: 'title', fallback: "title || 'Untitled'" });
    for (const level of [1, 2, 3, 4, 5, 6]) {
      for (const [key, value] of expressions) {
        headings[`h${level}-${key}`] = `<h${level}>{${value}}</h${level}>`;
      }
    }
    const files: Record<string, string> = {};
    for (const [name, jsx] of Object.entries(headings)) {
      files[`${name}.reactive.tsx`] = variant(original, heading, jsx);
    }
    const collision = variant(
      variant(original, 'function TodoReadOnly(', 'function ClientRegion('),
      '[title] =',
      '[inputs] =',
    );
    const title = 'const [title] = useReactiveState(todo.title);';
    const completed = 'const [completed] = useReactiveState(todo.completed);';
    const app = await application({
      ...files,
      'collision.reactive.tsx': variant(collision, heading, '<h3>{inputs}</h3>'),
      'type-name.reactive.tsx': variant(original, 'function TodoReadOnly(', 'function StateInput('),
      'middle.reactive.tsx': variant(
        original,
        `${title}\n  ${completed}`,
        `${completed}\n  ${title}`,
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, jsx] of Object.entries(headings)) {
      const client = output(compiled, app, `${name}.client.tsx`);
      const child = client.split('\nfunction ClientRegion(', 2)[1];

      expect(child).toContain(jsx);
    }
    const named = output(compiled, app, 'collision.client.tsx');

    expect(named).toContain('export default function ClientRegion(');
    expect(named).toMatch(/\nfunction ClientRegion\$2\(inputs\$2: /u);
    expect(output(compiled, app, 'type-name.client.tsx')).toContain(privateHeading);

    const middle = output(compiled, app, 'middle.client.tsx').split(
      '\nfunction ClientRegion(',
      1,
    )[0];

    expect(middle?.match(/stateOf<States\["(?:title|completed|estimate)"\]>/gu)).toStrictEqual([
      'stateOf<States["completed"]>',
      'stateOf<States["title"]>',
      'stateOf<States["estimate"]>',
    ]);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('runs the title in the owner for a shared or conditional heading and effectful siblings, else in a region', async () => {
    const original = await source(`${id}.reactive.tsx`);
    const cases: Record<string, readonly [string, string]> = {
      shared: [details, '<p>{title} {completed ? "done" : "open"} {estimate}</p>'],
      conditional: [heading, `{completed && ${heading}}`],
      hookSetter: ['[title] =', '[title, setTitle] ='],
      computed: [heading, '<h3>{title.toUpperCase()}</h3>'],
      typeQuery: [heading, '<h3>{title as typeof title | typeof completed}</h3>'],
      nonNull: [heading, '<h3>{title!}</h3>'],
      prop: [heading, '<h3>{title || id}</h3>'],
      unused: [details, '<p>{estimate}</p>'],
      middleSpace: [`${heading}\n      ${details}`, `${heading} ${details}`],
      effect: [details, '<p>{Date.now()} {completed ? "done" : "open"} {estimate}</p>'],
      checkbox: [
        details,
        '<input type="checkbox" checked={completed} readOnly title={String(estimate)} />',
      ],
      keyed: [heading, "<h3 key={estimate}>{title || '無題'}</h3>"],
      ref: [heading, '<h3 ref={() => {}}>{title}</h3>'],
      spread: [heading, '<h3 {...{ lang: "ja" }}>{title}</h3>'],
      event: [heading, '<h3 onClick={() => {}}>{title}</h3>'],
      attr: [details, details.replace('<p>', '<p title={String(estimate)}>')],
      duplicate: [heading, `${heading}${heading}`],
      sharedLast: [details, [details, '<p>{title}</p>'].join('')],
      spaceEntity: [range, `${heading}&nbsp;${details}`],
    };
    // The title is run by the owner, which runs the other states too, or not; else by a region.
    const whole = new Set([
      'computed',
      'conditional',
      'effect',
      'keyed',
      'prop',
      'ref',
      'spread',
      'unused',
    ]);
    const inOwner = new Set(['attr', 'checkbox', 'shared', 'sharedLast', 'typeQuery']);
    const spaced = `${heading}{' '}${details}`;
    const files: Record<string, string> = {
      'space-expression.reactive.tsx': variant(original, range, spaced),
    };
    for (const [name, [from, to]] of Object.entries(cases)) {
      files[`${name}.reactive.tsx`] = variant(original, from, to);
    }
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'space-expression.client.tsx')).toContain(inUnits(spaced));

    for (const [name, [from, to]] of Object.entries(cases)) {
      const client = output(compiled, app, `${name}.client.tsx`);

      expect(client.includes(titleInOwner)).toBe(whole.has(name) || inOwner.has(name));
      expect(client.includes('\nfunction ClientRegion(')).toBe(!whole.has(name));
      expect(client).not.toContain('function ReadOnlyHeading');
      expect(client).toContain(from === heading ? to : heading);
    }
  });
});
