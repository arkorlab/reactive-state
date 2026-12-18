import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Compiled, openTypeScript, writeOutputs } from '../src/compiler/index.ts';
import {
  type Application,
  application,
  compiledApp,
  node,
  output,
  removed,
} from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { typeChecked } from './support/type-checked.ts';

/**
 * What the compiler carries over beyond the application it is first measured against, its second
 * part, for the runner's shards (`compiler-features.test.ts` holds the first): dynamic sites of
 * what the browser computes of its local states, list sites, and the cases of data admission and
 * sharing past them. Each compiles the fixture's application of D1 (`reactiveDb` of a Drizzle
 * schema of SQLite's tables), its own sources.
 */

/** A source file of `lines`. */
function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

/** The project's pure normalization of a filter, shared by the authority and the browser. */
const TODO_FILTER = file(
  "import type { TodoFilter } from '@/navigation';",
  '',
  'export function normalizeFilter(value: string): TodoFilter {',
  "  return value === 'active' || value === 'done' ? value : 'all';",
  '}',
);

/** A hook of a local state, and a value it computes of it by a shared helper. */
const USE_TODO_FILTER = file(
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { TodoFilter } from '@/navigation';",
  "import { normalizeFilter } from '@/domain/todo-filter';",
  '',
  'export function useTodoFilter(initialFilter: TodoFilter) {',
  '  const [filter, setFilter] = useReactiveState<TodoFilter>(initialFilter);',
  '  const effectiveFilter = normalizeFilter(filter);',
  '',
  '  return { filter, setFilter, effectiveFilter };',
  '}',
);

/** A component that lists of a filter, `computed` the code it computes what it lists of. */
function filtered(name: string, computed: readonly string[], lists: string): string {
  return file(
    "import { Suspense } from 'react';",
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import type { TodoFilter } from '@/navigation';",
    "import TodoResults from '@/components/todo-results.reactive';",
    "import { normalizeFilter } from '@/domain/todo-filter';",
    "import { useTodoFilter } from '@/hooks/use-todo-filter';",
    '',
    `export default function ${name}({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {`,
    ...computed.map((line) => `  ${line}`),
    '  return (',
    '    <section>',
    '      <button type="button" onClick={() => setFilter(\'done\')}>{filter}</button>',
    '      <Suspense fallback={<p>loading</p>}>',
    '        <TodoResults projectId={projectId} filter={LISTS} />'.replace('LISTS', () => lists),
    '      </Suspense>',
    '    </section>',
    '  );',
    '}',
  );
}

/** Node code that sets `ran[component]` to the filters `component`'s site `d0` lists of three, `key` its input. */
function listing(out: string, component: string, key: string): string {
  const program = path.join(out, 'components', `${component}.authority.mts`);
  return [
    `{ const program = await import(${JSON.stringify(program)});`,
    "  const { d0 } = program.evaluate({ projectId: 'p1', initialFilter: 'all' }, $).sites;",
    `  ran[${JSON.stringify(component)}] = ['done', 'bogus', 'active'].map((value) => d0.render({ ${JSON.stringify(key)}: value }).props.filter); }`,
  ].join('\n');
}

/** The files the suite of sites of what the browser computes of its local states adds to its copy. */
const COMPUTED_SITES: Readonly<Record<string, string>> = {
  'components/aliased.reactive.tsx': filtered(
    'Aliased',
    [
      'const { filter, setFilter, effectiveFilter } = useTodoFilter(initialFilter);',
      'const filterAlias = effectiveFilter;',
      'const query = { filter: filterAlias };',
    ],
    'query.filter',
  ),
  'components/hooked.reactive.tsx': filtered(
    'Hooked',
    [
      'const { filter, setFilter, effectiveFilter } = useTodoFilter(initialFilter);',
      'const renderedFilter = effectiveFilter;',
    ],
    'renderedFilter',
  ),
  'components/unbound.reactive.tsx': filtered(
    'Unbound',
    [
      'const { setFilter, effectiveFilter } = useTodoFilter(initialFilter);',
      "const filter = 'shown';",
    ],
    'effectiveFilter',
  ),
  'components/inline.reactive.tsx': filtered(
    'Inline',
    [
      'const [filter, setFilter] = useReactiveState<TodoFilter>(initialFilter);',
      'const renderedFilter = normalizeFilter(filter);',
    ],
    'renderedFilter',
  ),
  'domain/todo-filter.ts': TODO_FILTER,
  'hooks/use-todo-filter.ts': USE_TODO_FILTER,
};

describe('dynamic sites of what the browser computes of its local states (v3)', () => {
  let api: API;
  let app: Application;
  let compiled: Compiled;

  beforeAll(async () => {
    api = openTypeScript();
    app = await application(COMPUTED_SITES);
    compiled = compiledApp(app, api);
    if (compiled.refusals.length > 0) {
      throw new Error(compiled.refusals.map((refusal) => refusal.message).join('\n'));
    }
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await removed(app);
  });

  it('renders a site of a value a hook computes of its state: the state sent, the value computed again of it', () => {
    const program = output(compiled, app, 'components/hooked.authority.mts');
    const client = output(compiled, app, 'components/hooked.client.tsx');

    expect(program).toContain("import { normalizeFilter } from '@/domain/todo-filter';");
    expect(program).toContain(
      '      d0: { inputs: ["useTodoFilter#0.filter"], render: ({ "useTodoFilter#0.filter": filter }) => $.h(TodoResults, { projectId: projectId, filter: $.counted(normalizeFilter(filter)) }) },',
    );
    expect(client).toContain('        {sites.of("d0", { "useTodoFilter#0.filter": filter })}');
  });

  it('computes again what an alias, an object and its property hold, as the browser does', () => {
    expect(output(compiled, app, 'components/aliased.authority.mts')).toContain(
      'render: ({ "useTodoFilter#0.filter": filter }) => $.h(TodoResults, { projectId: projectId, filter: ($.counted({ filter: $.counted(normalizeFilter(filter)) })).filter }) },',
    );
  });

  it('binds in its Client Component the state of a hook the component binds no name of, which the site is sent', () => {
    const client = output(compiled, app, 'components/unbound.client.tsx');

    // The component names `filter` itself: the item is bound under a name of its own.
    expect(client).toContain(
      '  const { setFilter, filter: filter$2 } = useTodoFilter(localOf<States["useTodoFilter#0.filter"]>(part, "useTodoFilter#0.filter"));',
    );
    expect(client).toContain('{sites.of("d0", { "useTodoFilter#0.filter": filter$2 })}');
  });

  it('computes again what the component computes of its own state, by a shared module', () => {
    expect(output(compiled, app, 'components/inline.authority.mts')).toContain(
      'd0: { inputs: ["filter"], render: ({ filter }) => $.h(TodoResults, { projectId: projectId, filter: $.counted(normalizeFilter(filter)) }) },',
    );
  });

  it('writes programs that list each filter as the application normalizes it, written any of the three ways', () => {
    writeOutputs(compiled.outputs, app.out);
    const ran = node(
      [
        "const { registerPaths } = await import('@arkorlab/reactive-state/authority');",
        `registerPaths(${JSON.stringify(app.tsconfig)});`,
        "const $ = { client: (part) => part, counted: (value) => value, method: (receiver, key) => { const fn = receiver[key]; return (...args) => Reflect.apply(fn, receiver, args); }, fragment: 'fragment', h: (type, props, ...children) => ({ children, props, type }) };",
        'const ran = {};',
        listing(app.out, 'hooked', 'useTodoFilter#0.filter'),
        listing(app.out, 'aliased', 'useTodoFilter#0.filter'),
        listing(app.out, 'inline', 'filter'),
        'process.stdout.write(JSON.stringify(ran));',
      ].join('\n'),
      app.root,
    );

    expect(ran.stderr).toBe('');
    expect(JSON.parse(ran.stdout) as unknown).toStrictEqual({
      aliased: ['done', 'all', 'active'],
      hooked: ['done', 'all', 'active'],
      inline: ['done', 'all', 'active'],
    });
  });

  it('writes what the application’s type check accepts', async () => {
    const checked = await typeChecked(api, COMPUTED_SITES);

    expect(checked.stdout + checked.stderr).toBe('');
  });
});

describe('borrowed methods', () => {
  // R108: the borrowed function retains its own semantics and defers unread inputs.
  it('takes valid borrowed method arguments and leaves unknown arguments for the authority', async () => {
    using api = openTypeScript();
    const app = await application({
      'components/borrowed-arguments.reactive.tsx': file(
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import TodoCommands from '@/components/todo-commands.reactive';",
        '',
        'export default function BorrowedArguments({ projectId, first, values, index, args }: { projectId: string; first: string; values: number[]; index: number; args: unknown[] }) {',
        '  const digits = [2];',
        '  const fixed = Number.prototype.toFixed;',
        "  const [id, setId] = useReactiveState<string>(first === '' ? (",
        '    Array.prototype.reduce.call([1], (a, b) => a + b),',
        '    Array.prototype.reduce.apply([], [(a, b) => a + b, 0]),',
        '    Reflect.apply(Array.prototype.reduceRight, [], [(a, b) => a + b, 0]),',
        '    Array.prototype.with.call([1], -1, 0),',
        '    Array.prototype.with.call(new BigInt64Array(1), 0, 1),',
        '    fixed.apply(1, digits),',
        "    Reflect.apply(String.prototype.repeat, 'x', [1]),",
        '    Date.prototype.toISOString.call(new Date(0)),',
        '    DataView.prototype.getInt8.apply(new DataView(new ArrayBuffer(1)), [0]),',
        "    Headers.prototype.append.call(new Headers(), 'x', 'y'),",
        '    BigInt64Array.prototype.fill.call(new BigInt64Array(1), 1n),',
        "    Reflect.apply(Number.prototype.toLocaleString, 1, ['en-US']),",
        '    Array.prototype.map.call([], (value) => value),',
        '    Array.prototype.toString.call(1, 1),',
        "    Object.prototype.toLocaleString.call(1, 'bad_locale'),",
        '    Array.prototype.reduce.call(values, (a, b) => a + b),',
        '    Array.prototype.with.call([1], index, 0),',
        '    Reflect.apply(Array.prototype.reduce, [], args),',
        "    'ok') : first);",
        '  return <section><button onClick={() => setId(first)}>change</button><TodoCommands projectId={projectId} id={id} /></section>;',
        '}',
      ),
    });

    try {
      expect(compiledApp(app, api).refusals).toStrictEqual([]);
    } finally {
      await removed(app);
    }
  });
});

/** A component that calls a hook twice, and reads one value it computes in two sites. */
const TWICE = file(
  "import { Suspense } from 'react';",
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { useTodoFilter } from '@/hooks/use-todo-filter';",
  '',
  'export default function Twice({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  '  const { filter, setFilter, effectiveFilter } = useTodoFilter(initialFilter);',
  "  const { filter: other, setFilter: setOther, effectiveFilter: otherFilter } = useTodoFilter('done');",
  '  const shownFilter = effectiveFilter;',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setFilter(\'done\')}>{filter}</button>',
  '      <button type="button" onClick={() => setOther(\'all\')}>{other}</button>',
  '      <Suspense fallback={<p>loading</p>}>',
  '        <TodoResults projectId={projectId} filter={shownFilter} />',
  '        <TodoResults projectId={projectId} filter={otherFilter} />',
  '        <TodoResults projectId={projectId} filter={shownFilter} />',
  '      </Suspense>',
  '    </section>',
  '  );',
  '}',
);

/** A hook whose value asserts a type its module imports, which the component imports none of. */
const USE_SHOWN_FILTER = file(
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { TodoFilter } from '@/navigation';",
  "import type { Shown } from '@/domain/shown';",
  "import { normalizeFilter } from '@/domain/todo-filter';",
  '',
  'export function useShownFilter(initialFilter: TodoFilter) {',
  '  const [filter, setFilter] = useReactiveState<TodoFilter>(initialFilter);',
  '  const shown = normalizeFilter(filter) as Shown;',
  '',
  '  return { filter, setFilter, shown };',
  '}',
);

const TYPED = file(
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { useShownFilter } from '@/hooks/use-shown-filter';",
  '',
  'export default function Typed({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  '  const { filter, setFilter, shown } = useShownFilter(initialFilter);',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setFilter(\'done\')}>{filter}</button>',
  '      <TodoResults projectId={projectId} filter={shown} />',
  '    </section>',
  '  );',
  '}',
);

/** A component whose site's own code declares the name of the hook's state it is rendered of. */
const SHADOWED = file(
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { useTodoFilter } from '@/hooks/use-todo-filter';",
  '',
  'export default function Shadowed({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  '  const { setFilter, effectiveFilter } = useTodoFilter(initialFilter);',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setFilter(\'done\')}>done</button>',
  "      <TodoResults projectId={projectId} filter={['x'].map((filter) => (filter === 'x' ? effectiveFilter : 'all'))[0] ?? 'all'} />",
  '    </section>',
  '  );',
  '}',
);

/** A component whose own state has the name of a hook's state its site is rendered of. */
const MIXED = file(
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { useTodoFilter } from '@/hooks/use-todo-filter';",
  '',
  'export default function Mixed({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  '  const { setFilter: setOther, effectiveFilter } = useTodoFilter(initialFilter);',
  "  const [filter, setFilter] = useReactiveState<TodoFilter>('all');",
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setFilter(\'done\')}>{filter}</button>',
  '      <button type="button" onClick={() => setOther(\'done\')}>other</button>',
  "      <TodoResults projectId={projectId} filter={filter === 'all' ? effectiveFilter : filter} />",
  '    </section>',
  '  );',
  '}',
);

/** A hook a site's value is computed of a parameter of, which its type types wider than a call writes it. */
const USE_MODE = file(
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { TodoFilter } from '@/navigation';",
  '',
  "export function useMode(initialFilter: TodoFilter, mode: 'all' | 'done') {",
  '  const [filter, setFilter] = useReactiveState<TodoFilter>(initialFilter);',
  "  const shown: TodoFilter = mode === 'done' ? 'done' : filter;",
  '',
  '  return { filter, setFilter, shown };',
  '}',
);

const MODED = file(
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { useMode } from '@/hooks/use-mode';",
  '',
  'export default function Moded({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  "  const { filter, setFilter, shown } = useMode(initialFilter, 'all');",
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setFilter(\'done\')}>{filter}</button>',
  '      <TodoResults projectId={projectId} filter={shown} />',
  '    </section>',
  '  );',
  '}',
);

/** A component whose handler, declared first, reads a constant a site is computed of, declared after it. */
const AHEAD = file(
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { useTodoFilter } from '@/hooks/use-todo-filter';",
  '',
  'export default function Ahead({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  '  const { filter, setFilter, effectiveFilter } = useTodoFilter(initialFilter);',
  '  const again = () => setFilter(shownFilter);',
  '  const shownFilter = effectiveFilter;',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={again}>{filter}</button>',
  '      <TodoResults projectId={projectId} filter={shownFilter} />',
  '    </section>',
  '  );',
  '}',
);

/** A hook whose state has a name the Client Component's own code reads: `part`. */
const USE_PART = file(
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { TodoFilter } from '@/navigation';",
  "import { normalizeFilter } from '@/domain/todo-filter';",
  '',
  'export function usePart(initialPart: TodoFilter) {',
  '  const [part, setPart] = useReactiveState<TodoFilter>(initialPart);',
  '  const label = normalizeFilter(part);',
  '',
  '  return { part, setPart, label };',
  '}',
);

const PARTED = file(
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { usePart } from '@/hooks/use-part';",
  '',
  'export default function Parted({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  '  const { setPart, label } = usePart(initialFilter);',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setPart(\'done\')}>done</button>',
  '      <TodoResults projectId={projectId} filter={label} />',
  '    </section>',
  '  );',
  '}',
);

/** The line of `Twice`'s program that renders the site `name` of the hook's state `key`. */
function twiceSite(name: string, key: string): string {
  return `      ${name}: { inputs: ["${key}"], render: ({ "${key}": filter }) => $.h(TodoResults, { projectId: projectId, filter: $.counted(normalizeFilter(filter)) }) },`;
}

/** The files the suite of what a dynamic site's values are computed of adds to its copy. */
const SITE_VALUES: Readonly<Record<string, string>> = {
  'components/ahead.reactive.tsx': AHEAD,
  'components/mixed.reactive.tsx': MIXED,
  'components/moded.reactive.tsx': MODED,
  'components/parted.reactive.tsx': PARTED,
  'components/shadowed.reactive.tsx': SHADOWED,
  'components/twice.reactive.tsx': TWICE,
  'components/typed.reactive.tsx': TYPED,
  'domain/shown.ts': file("export type Shown = 'active' | 'all' | 'done';"),
  'domain/todo-filter.ts': TODO_FILTER,
  'hooks/use-mode.ts': USE_MODE,
  'hooks/use-part.ts': USE_PART,
  'hooks/use-shown-filter.ts': USE_SHOWN_FILTER,
  'hooks/use-todo-filter.ts': USE_TODO_FILTER,
};

describe('what a dynamic site’s values are computed of, written where its function stands', () => {
  let api: API;
  let app: Application;
  let compiled: Compiled;

  beforeAll(async () => {
    api = openTypeScript();
    app = await application(SITE_VALUES);
    compiled = compiledApp(app, api);
    if (compiled.refusals.length > 0) {
      throw new Error(compiled.refusals.map((refusal) => refusal.message).join('\n'));
    }
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await removed(app);
  });

  it('computes each call of a hook of its own states, and each site of all the states its value is computed of', () => {
    const program = output(compiled, app, 'components/twice.authority.mts');
    const client = output(compiled, app, 'components/twice.client.tsx');

    expect(program).toContain(twiceSite('d0', 'useTodoFilter#0.filter'));
    expect(program).toContain(twiceSite('d1', 'useTodoFilter#1.filter'));
    // A value two sites read is followed for each.
    expect(program).toContain(twiceSite('d2', 'useTodoFilter#0.filter'));
    expect(client).toContain('{sites.of("d0", { "useTodoFilter#0.filter": filter })}');
    expect(client).toContain('{sites.of("d1", { "useTodoFilter#1.filter": other })}');
    expect(client).toContain('{sites.of("d2", { "useTodoFilter#0.filter": filter })}');
  });

  it('imports a type a hook’s code names as the hook’s module imports it', () => {
    const program = output(compiled, app, 'components/typed.authority.mts');

    expect(program).toContain("import type { Shown } from '@/domain/shown';");
    expect(program).toContain('filter: ($.counted(normalizeFilter(filter)) as Shown)');
  });

  it('names an input apart from what the site’s own code declares', () => {
    const program = output(compiled, app, 'components/shadowed.authority.mts');
    const client = output(compiled, app, 'components/shadowed.client.tsx');

    expect(program).toContain(
      "render: ({ \"useTodoFilter#0.filter\": filter$2 }) => $.h(TodoResults, { projectId: projectId, filter: $.counted($.method($.counted(['x']), \"map\")((filter) => $.counted((filter === 'x' ? $.counted(normalizeFilter(filter$2)) : 'all'))))[0] ?? 'all' }) },",
    );
    expect(client).toContain('{sites.of("d0", { "useTodoFilter#0.filter": filter$2 })}');
  });

  it('names a hook’s state apart from the component’s own of that name', () => {
    const program = output(compiled, app, 'components/mixed.authority.mts');
    const client = output(compiled, app, 'components/mixed.client.tsx');

    expect(program).toContain(
      'render: ({ "useTodoFilter#0.filter": filter$2, filter }) => $.h(TodoResults, { projectId: projectId, filter: filter === \'all\' ? $.counted(normalizeFilter(filter$2)) : filter }) },',
    );
    expect(client).toContain('{sites.of("d0", { "useTodoFilter#0.filter": filter$2, filter })}');
  });

  it('binds an item of a hook’s call under no name the Client Component reads itself', () => {
    const client = output(compiled, app, 'components/parted.client.tsx');

    expect(client).toContain(
      '  const { setPart, part: part$2 } = usePart(localOf<States["usePart#0.part"]>(part, "usePart#0.part"));',
    );
    expect(client).toContain('{sites.of("d0", { "usePart#0.part": part$2 })}');
  });

  it('keeps in the browser a constant a site is computed of that a function kept reads, declared before it', () => {
    const client = output(compiled, app, 'components/ahead.client.tsx');

    expect(client).toContain('const again = () => setFilter(shownFilter);');
    expect(client).toContain('const shownFilter = effectiveFilter;');
  });

  it('types what a call gives a hook’s parameter as the parameter’s annotation does, as the hook’s code reads it', () => {
    const program = output(compiled, app, 'components/moded.authority.mts');

    expect(program).toContain("(('all' as 'all' | 'done') === 'done' ? 'done' : filter)");
  });

  it('writes what the application’s type check accepts', async () => {
    const checked = await typeChecked(api, SITE_VALUES);

    expect(checked.stdout + checked.stderr).toBe('');
  });
});

/** A component that shows the detail of each panel open, `array` what it maps, `computed` how. */
function panelled(
  name: string,
  {
    array,
    computed,
    imports,
  }: { array: string; computed: readonly string[]; imports: readonly string[] },
): string {
  return file(
    "import { Suspense } from 'react';",
    "import { PanelCard } from '@/controls/todo-panels';",
    "import TodoDetails from '@/components/todo-details.reactive';",
    ...imports,
    '',
    `export default function ${name}({ projectId, initialSelectedId }: { projectId: string; initialSelectedId: string }) {`,
    '  const initialPanels = initialPanelsFor(initialSelectedId);',
    ...computed.map((line) => `  ${line}`),
    '  return (',
    '    <section>',
    '      <button type="button" onClick={() => openPanel(\'t2\')}>open</button>',
    '      <Suspense fallback={<p>loading</p>}>',
    '        {ARRAY.map((panel) => ('.replace('ARRAY', () => array),
    '          <PanelCard key={panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>',
    "            <TodoDetails key={projectId + ':' + panel.todoId} projectId={projectId} id={panel.todoId} />",
    '          </PanelCard>',
    '        ))}',
    '      </Suspense>',
    '    </section>',
    '  );',
    '}',
  );
}

const HOOKED_PANELS = {
  array: 'panels',
  computed: ['const { panels, openPanel } = useTodoPanels(initialPanels);'],
  imports: [
    "import { initialPanelsFor } from '@/domain/todo-panels';",
    "import { useTodoPanels } from '@/hooks/use-todo-panels';",
  ],
};

/** The program of `component` of the application `out` holds, its list `d0` run of `panels`, `key` its input. */
function itemsListed(out: string, component: string, key: string): string {
  const program = path.join(out, 'components', `${component}.authority.mts`);
  const panels = JSON.stringify([
    { panelId: 'A', todoId: 't1' },
    { panelId: 'B', todoId: 't1' },
    { panelId: 'C', todoId: 't2' },
  ]);
  return [
    `{ const program = await import(${JSON.stringify(program)});`,
    "  const { d0 } = program.evaluate({ projectId: 'p1', initialSelectedId: 't1' }, $).sites;",
    `  ran[${JSON.stringify(component)}] = d0.each({ ${JSON.stringify(key)}: ${panels} }).map(({ item, key, render }) => ({ item, key, props: render().props })); }`,
  ].join('\n');
}

/** The files the suite of list sites adds to its copy. */
const LIST_SITES: Readonly<Record<string, string>> = {
  'components/aliased-panels.reactive.tsx': panelled('AliasedPanels', {
    ...HOOKED_PANELS,
    array: 'cards',
    computed: [
      ...HOOKED_PANELS.computed,
      'const sourcePanels = panels;',
      'const cards = sourcePanels.map((item) => ({ panelId: item.panelId, todoId: item.todoId }));',
    ],
  }),
  'components/hooked-panels.reactive.tsx': panelled('HookedPanels', HOOKED_PANELS),
  'components/identity-panels.reactive.tsx': panelled('IdentityPanels', {
    ...HOOKED_PANELS,
    array: 'others',
    computed: [
      ...HOOKED_PANELS.computed,
      'const cards = panels.map((panel) => ({ panelId: panel.panelId, todoId: panel.todoId }));',
      "const firstCard = cards.find((card) => card.todoId !== '');",
      'const others = cards.filter((card) => card !== firstCard);',
    ],
  }),
  'components/sorted-panels.reactive.tsx': panelled('SortedPanels', {
    ...HOOKED_PANELS,
    array: 'ordered',
    computed: [
      ...HOOKED_PANELS.computed,
      "const ordered = [...panels].sort().toReversed().filter((panel) => String(panel.todoId) !== '');",
    ],
  }),
  'components/padded-panels.reactive.tsx': panelled('PaddedPanels', {
    ...HOOKED_PANELS,
    array: 'labelled',
    computed: [
      ...HOOKED_PANELS.computed,
      "const labelled = panels.filter((card) => card.todoId.padStart(2, '0').includes('t') && 'ab'.repeat(2) !== '');",
    ],
  }),
  'components/keyed-details.reactive.tsx': file(
    "import TodoDetails from '@/components/todo-details.reactive';",
    "import { initialPanelsFor } from '@/domain/todo-panels';",
    "import { useTodoPanels } from '@/hooks/use-todo-panels';",
    '',
    'export default function KeyedDetails({ projectId, initialSelectedId }: { projectId: string; initialSelectedId: string }) {',
    '  const { panels, openPanel } = useTodoPanels(initialPanelsFor(initialSelectedId));',
    '  return (',
    '    <section>',
    '      <button type="button" onClick={() => openPanel(\'t2\')}>open</button>',
    "      {panels.map((panel) => <TodoDetails key={projectId + ':' + panel.panelId} projectId={projectId} id={panel.todoId} />)}",
    '    </section>',
    '  );',
    '}',
  ),
  'components/inline-panels.reactive.tsx': panelled('InlinePanels', {
    array: 'panels',
    computed: [
      'const [panels, setPanels] = useReactiveState<readonly TodoPanel[]>(initialPanels);',
      'const openPanel = (todoId: string): void => {',
      '  const candidate: TodoPanel = { panelId: crypto.randomUUID(), todoId };',
      '  setPanels((current) => appendPanels(current, [candidate]));',
      '};',
    ],
    imports: [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      "import { appendPanels, initialPanelsFor, type TodoPanel } from '@/domain/todo-panels';",
    ],
  }),
};

describe('list sites: a reactive component the browser renders for each item of a keyed `.map()` (v3)', () => {
  let api: API;
  let app: Application;
  let compiled: Compiled;

  beforeAll(async () => {
    api = openTypeScript();
    app = await application(LIST_SITES);
    compiled = compiledApp(app, api);
    if (compiled.refusals.length > 0) {
      throw new Error(compiled.refusals.map((refusal) => refusal.message).join('\n'));
    }
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await removed(app);
  });

  it('maps the array again of the state it reads, to each item’s key, the item, and its element', () => {
    const program = output(compiled, app, 'components/hooked-panels.authority.mts');

    expect(program).toContain(
      '      d0: { inputs: ["useTodoPanels#0.panels"], each: ({ "useTodoPanels#0.panels": panels }) => $.method(panels, "map")((panel) => $.counted({ item: panel, key: panel.panelId, render: () => $.h(TodoDetails, { key: $.counted(projectId + \':\' + panel.todoId), projectId: projectId, id: panel.todoId }) })) },',
    );
  });

  it('keeps the browser’s `.map()`, each item shown by its key and the item', () => {
    const client = output(compiled, app, 'components/hooked-panels.client.tsx');

    expect(client).toContain('        {panels.map((panel) => (');
    expect(client).toContain(
      '          <PanelCard key={panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>',
    );
    expect(client).toContain(
      '            {sites.item("d0", { "useTodoPanels#0.panels": panels }, { item: panel, key: panel.panelId })}',
    );
  });

  it('keys an item of its own element by what the browser computes too', () => {
    const client = output(compiled, app, 'components/keyed-details.client.tsx');

    expect(client).toContain('const { projectId } = part.props');
    expect(client).toContain(
      '      {panels.map((panel) => sites.item("d0", { "useTodoPanels#0.panels": panels }, { item: panel, key: projectId + \':\' + panel.panelId }))}',
    );
  });

  it('maps an array sorted on a copy, or by what answers a new one, of globals of what they are given alone', () => {
    const program = output(compiled, app, 'components/sorted-panels.authority.mts');

    expect(program).toContain(
      `each: ({ "useTodoPanels#0.panels": panels }) => $.method($.counted($.method($.counted($.method($.counted($.method($.counted([...panels]), "sort")()), "toReversed")()), "filter")((panel) => $.counted($.counted(String(panel.todoId)) !== ''))), "map")((panel) => $.counted({ item: panel, key: panel.panelId,`,
    );
  });

  it('computes text as long as the code says', () => {
    const program = output(compiled, app, 'components/padded-panels.authority.mts');

    expect(program).toContain(
      'each: ({ "useTodoPanels#0.panels": panels }) => $.method($.counted($.method(panels, "filter")((card) => $.counted($.counted($.method($.counted($.method(card.todoId, "padStart")(2, \'0\')), "includes")(\'t\')) && $.counted($.method(\'ab\', "repeat")(2)) !== \'\'))), "map")((panel) => $.counted({',
    );
  });

  it('computes a value read twice once, so an item one read finds is an item of the other’s array', () => {
    writeOutputs(compiled.outputs, app.out);
    const ran = node(
      [
        "const { registerPaths } = await import('@arkorlab/reactive-state/authority');",
        `registerPaths(${JSON.stringify(app.tsconfig)});`,
        "const $ = { client: (part) => part, counted: (value) => value, method: (receiver, key) => { const fn = receiver[key]; return (...args) => Reflect.apply(fn, receiver, args); }, fragment: 'fragment', h: (type, props, ...children) => ({ children, props, type }) };",
        'const ran = {};',
        itemsListed(app.out, 'identity-panels', 'useTodoPanels#0.panels'),
        'process.stdout.write(JSON.stringify(ran));',
      ].join('\n'),
      app.root,
    );
    const listed = JSON.parse(ran.stdout) as Readonly<
      Record<string, readonly { readonly key: string }[]>
    >;

    expect(output(compiled, app, 'components/identity-panels.authority.mts')).toContain(
      'each: ({ "useTodoPanels#0.panels": panels }) => { const cards = $.counted($.method(panels, "map")((panel) => ($.counted({ panelId: panel.panelId, todoId: panel.todoId })))); return $.method($.counted($.method(cards, "filter")((card) => $.counted(card !== $.counted($.method(cards, "find")((card) => $.counted(card.todoId !== \'\')))))), "map")((panel) => $.counted({',
    );
    expect(ran.stderr).toBe('');
    expect(listed['identity-panels']?.map(({ key }) => key)).toStrictEqual(['B', 'C']);
  });

  it('says in the manifest which sites are lists', () => {
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly components: Readonly<Record<string, { readonly sites: unknown }>>;
    };

    expect(manifest.components['components/hooked-panels']?.sites).toStrictEqual({
      d0: { guard: [], inputs: ['useTodoPanels#0.panels'], list: true },
    });
  });

  it('writes programs that list each panel alike, the array of a hook’s state, of the component’s, or of a copy of an alias', () => {
    writeOutputs(compiled.outputs, app.out);
    const ran = node(
      [
        "const { registerPaths } = await import('@arkorlab/reactive-state/authority');",
        `registerPaths(${JSON.stringify(app.tsconfig)});`,
        "const $ = { client: (part) => part, counted: (value) => value, method: (receiver, key) => { const fn = receiver[key]; return (...args) => Reflect.apply(fn, receiver, args); }, fragment: 'fragment', h: (type, props, ...children) => ({ children, props, type }) };",
        'const ran = {};',
        itemsListed(app.out, 'hooked-panels', 'useTodoPanels#0.panels'),
        itemsListed(app.out, 'inline-panels', 'panels'),
        itemsListed(app.out, 'aliased-panels', 'useTodoPanels#0.panels'),
        'process.stdout.write(JSON.stringify(ran));',
      ].join('\n'),
      app.root,
    );
    const listed = JSON.parse(ran.stdout) as Readonly<Record<string, unknown>>;
    const items = ['A', 'B', 'C'].map((key, index) => {
      const todoId = index < 2 ? 't1' : 't2';
      return {
        item: { panelId: key, todoId },
        key,
        props: { id: todoId, key: `p1:${todoId}`, projectId: 'p1' },
      };
    });

    expect(ran.stderr).toBe('');
    expect(listed).toStrictEqual({
      'aliased-panels': items,
      'hooked-panels': items,
      'inline-panels': items,
    });
  });

  it('writes what the application’s type check accepts', async () => {
    const checked = await typeChecked(api, LIST_SITES);

    expect(checked.stdout + checked.stderr).toBe('');
  });
});

describe('a shared module with local error type aliases', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const app of apps) {
      await removed(app);
    }
  });

  it.each([
    'type PR479R6PromiseData<T> = T extends Promise<infer U> ? U : never; function frames(error: PR479R6PromiseData<Promise<{ stack: string }>>): string { return error.stack; }',
    'type PR479R8OptionalData<T> = T extends (value?: string) => unknown ? { stack: string } : Error; function frames(error: PR479R8OptionalData<(value: string | undefined) => void>): string { return error.stack; }',
    'type PR479R8VoidData<T> = T extends () => unknown ? { stack: string } : Error; function frames(error: PR479R8VoidData<(value: void) => void>): string { return error.stack; }',
    'interface PR479R7InterfaceData { stack: string } interface Failure extends PR479R7InterfaceData {} function frames(error: Failure): string { return error.stack; }',
    'type PR479R7ComposedData<T> = T extends { [key: string]: infer V } ? V : never; function frames(error: PR479R7ComposedData<{ [key: string]: Promise<{ stack: string }> }> extends Promise<infer V> ? V : never): string { return error.stack; }',
    'type PR479R7OptionalData<T> = T extends (value?: string) => infer R ? R : { stack: string }; function frames(error: PR479R7OptionalData<(value: string | undefined) => { stack: string }>): string { return error.stack; }',
    'type PR479R7NestedData<T> = T extends (value: { nested: infer V }) => unknown ? V : never; function frames(error: PR479R7NestedData<(value: { nested: { stack: string } }) => void>): string { return error.stack; }',
    'type PR479R7FunctionData<T> = T extends () => infer R ? R : never; function frames(error: PR479R7FunctionData<() => { stack: string }>): string { return error.stack; }',
    'type PR479R7VariadicData<T> = T extends (...args: never[]) => infer R ? R : never; function frames(error: PR479R7VariadicData<() => { stack: string }>): string { return error.stack; }',
    'type PR479R7StringIndexData<T> = T extends { [key: string]: infer V } ? V : never; function frames(error: PR479R7StringIndexData<{ [key: string]: { stack: string } }>): string { return error.stack; }',
    'type PR479R7NumberIndexData<T> = T extends { [key: number]: infer V } ? V : never; function frames(error: PR479R7NumberIndexData<{ [key: number]: { stack: string } }>): string { return error.stack; }',
    'type PR479R6TupleData<T> = T extends [infer H, ...unknown[]] ? H : never; function frames(error: PR479R6TupleData<[{ stack: string }]>): string { return error.stack; }',
    'type PR479R6IndexData = { [key: string]: { stack: string } }; function frames(error: PR479R6IndexData["failure"]): string { return error.stack; }',
    'type PR479R6Numeric<T> = T extends number ? { stack: string } : Error; function frames(error: PR479R6Numeric<-1>): string { return error.stack; }',
    'type PR479R6Subclass<T> = T extends RangeError ? { stack: string } : Error; function frames(error: PR479R6Subclass<TypeError>): string { return error.stack; }',
    'const Base = class { stack = "data"; }; class Error extends Base {} function frames(error: Error): string { return error.stack; }',
    'type Wrapped<T> = T extends boolean | Error ? { stack: string } : Error; function frames(error: Wrapped<boolean>): string { return error.stack; }',
    'type Take<T> = T extends { error: infer U } ? U : never; function frames(error: Take<{ error: { stack: string } } | { error: { stack: string }; unrelated: Error }>): string { return error.stack; }',

    'type Wrapped<T> = T extends object ? { stack: string } : Error; function frames(error: Wrapped<string[]>): string { return error.stack; }',

    'type Wrapped<T> = T extends infer Inferred ? Inferred : never; function frames(error: Wrapped<{ stack: string }>): string { return error.stack; }',
    'type Wrapped = Readonly<{ stack: string }>; function frames(error: Wrapped): string { return error.stack; }',
    'type Wrapped<T> = T extends string ? Wrapped<{ stack: string }> : T; function frames(error: Wrapped<string>): string { return error.stack; }',
    "type Wrapped = { error: Error; data: { stack: string } }['data']; function frames(error: Wrapped): string { return error.stack; }",
    'interface Failure {} class Failure { stack = "data"; } function frames(error: Failure): string { return error.stack; }',
    'type Readonly<T> = { stack: string }; type Wrapped = Readonly<Error>; function frames(error: Wrapped): string { return error.stack; }',

    'type Wrapped<T> = T extends unknown ? T : never; function frames(error: Wrapped<{ stack: string }>): string { return error.stack; }',
    'type Wrapped<T> = T extends unknown ? { stack: string } : Error; function frames(error: Wrapped<Error>): string { return error.stack; }',
    'type Wrapped<T> = T extends string ? Error : { stack: string }; function frames(error: Wrapped<number>): string { return error.stack; }',
    'class Data { stack = "data"; } class Error extends Data {} function frames(error: Error): string { return error.stack; }',
    'function dec(_value: unknown) { return (_class: unknown) => {}; } const Data = @dec(((error: Error) => error.stack)({ stack: "data" })) class Error { stack = "data"; }; function frames(_value: unknown): string { return new Data().stack; }',
    "function frames(value: unknown): string { switch ('data') { case 'data': type Error = { stack: string }; function read(error: Error): string { return error.stack; } return read({ stack: 'data' }); default: return ''; } }",
    "function frames(value: unknown): string { switch ('data') { case 'data': interface Error { stack: string }; function read(error: Error): string { return error.stack; } return read({ stack: 'data' }); default: return ''; } }",
    "function frames(value: unknown): string { switch ('data') { case 'data': class Error { stack = 'data'; }; function read(error: Error): string { return error.stack; } return read({ stack: 'data' }); default: return ''; } }",
    'type Wrapped<T> = { stack: string }; function frames(error: Wrapped<Error>): string { return error.stack; }',
    "type Identity<T> = T; type Maybe<T> = Identity<T> | undefined; function frames(error: Maybe<{ stack: string }>): string { return error?.stack ?? ''; }",
    "type Maybe<T = { stack: string }> = T | undefined; function frames(error: Maybe): string { return error?.stack ?? ''; }",
    'type Wrapped<Error> = Error; function frames(error: Wrapped<{ stack: string }>): string { return error.stack; }',
    'type Identity<T> = T; function frames<Error extends { stack: string }>(error: Identity<Error>): string { return error.stack; }',
    'type Wrapped = { readonly stack: string }; function frames(error: Wrapped): string { return error.stack; }',
    "type Wrapped = Error; function frames(value: unknown): string { type Wrapped = { readonly stack: string }; const error: Wrapped = { stack: 'data' }; return error.stack; }",
    'type Wrapped = Error; function frames<Wrapped extends { stack: string }>(error: Wrapped): string { return error.stack; }',
    'type Error = { readonly stack: string }; type Wrapped = Error; function frames(error: Wrapped): string { return error.stack; }',
    "import type { Error } from '@/domain/error-data'; type Wrapped = Error; function frames(error: Wrapped): string { return error.stack; }",
    "import type Error from '@/domain/error-data'; type Wrapped = Error; function frames(error: Wrapped): string { return error.stack; }",
  ])(
    'keeps application stack data shared across type aliases and shadows: %s',
    async (declarations) => {
      const helper = [
        "import type { TodoFilter } from '@/navigation';",
        declarations,
        'export function normalizeFilter(value: string): TodoFilter {',
        "  return frames({ stack: 'data' }).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all';",
        '}',
      ].join('\n');
      const app = await application({
        'domain/error-data.ts':
          'export type Error = { readonly stack: string }; export type { Error as default };',
        'domain/todo-filter.ts': helper,
      });
      apps.push(app);
      const compiled = compiledApp(app, api);

      expect(compiled.refusals).toStrictEqual([]);
      expect(output(compiled, app, 'components/project-workspace.authority.mts')).toContain(
        'normalizeFilter',
      );
    },
  );
});

describe('intersection never data admission', () => {
  const { apps, compile } = compilerApplications();

  it('keeps PR479IntersectionNeverData plain branches shared', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'type PR479IntersectionNeverData = (string & number) extends never ? { stack: string } : { stack: string }; function frames(error: PR479IntersectionNeverData): string { return error.stack; }',
        "export function normalizeFilter(value: string): TodoFilter { return frames({ stack: 'fixed' }).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all'; }",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('callback rest container admission', () => {
  const { apps, compile } = compilerApplications();

  it('keeps PR479CallbackRestFreshArray separate from its argument', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'function frames(error:Error){let result:string|undefined;new Set([error]).forEach((...values:unknown[])=>{result=(values as {stack?:string}).stack});return result;}',
        "export function normalizeFilter(value: string): TodoFilter { return String(frames(new Error('ours'))).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all'; }",
      ].join('\n'),
    });

    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('mapper rest container admission', () => {
  const { apps, compile } = compilerApplications();

  it('keeps PR479MapperRestFreshArray distinct from its first argument', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'function frames(error:Error){return ([error].map((...values:unknown[])=>values)[0] as {stack?:string}).stack;}',
        "export function normalizeFilter(value: string): TodoFilter { return String(frames(new Error('ours'))).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all'; }",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('native Error cause data boundary', () => {
  const { apps, compile } = compilerApplications();

  it('cause literal member data remains admitted', async () => {
    const app = await application({
      'domain/todo-filter.ts':
        'import type { TodoFilter } from \'@/navigation\';\nfunction frames(){return(new Error("ours",{cause:{stack:"fixed"}}).cause as{stack:string}).stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames()).length>40?"all":value==="active"||value==="done"?value:"all";}',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('repeated resolved structural data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the selected ordinary data branch', async () => {
    const app = await application({
      'domain/todo-filter.ts':
        "import type { TodoFilter } from '@/navigation';\ntype A0=number;type A1={x:A0,y:A0};type A2={x:A1,y:A1};type A3={x:A2,y:A2};type A4={x:A3,y:A3};type Failure=A4 extends A4?{stack:string}:Error;\nfunction frames(value:Failure){return value.stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames({stack:'fixed'})).length>40?'all':value==='active'||value==='done'?value:'all';}\n",
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('interface any index ordinary result', () => {
  const { apps, compile } = compilerApplications();

  it('takes the native any-index ordinary branch', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'interface Bag{x:string}type Failure=Bag extends {[key:string]:any}?{stack:string}:Error;function frames(value:Failure){return value.stack;}',
        "export function normalizeFilter(value:string):TodoFilter{return String(frames({stack:'fixed'})).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('own array text argument', () => {
  const { apps, compile } = compilerApplications();

  it('keeps a source-written array text method', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        "function frames(error:Error){const values=[error];values.toString=()=> 'fixed';return 'x'.concat(values as never);}",
        "export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error('ours'))).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('later argument preserves array text override', () => {
  const { apps, compile } = compilerApplications();

  it('keeps complete argument evaluation before text conversion', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        "function frames(error:Error){const values=[error];return 'x'.concat(values as never,(values.toString=()=> 'fixed',''));}",
        "export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error('ours'))).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('nonconstructible ignored tail preserves array opacity', () => {
  const { apps, compile } = compilerApplications();

  it('keeps a native failure before array text conversion', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        "function frames(error:Error){return ('x'.startsWith as (...args:unknown[])=>boolean)([error],0,new (String.prototype as unknown as new()=>unknown)());}",
        "export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error('ours'))).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('unguarded not-found boundary root', () => {
  const { apps, compile } = compilerApplications();

  it('keeps an unregistered root outside route guards', async () => {
    const app = await application({
      'components/not-found-status.reactive.tsx':
        "import {useReactiveState} from '@arkorlab/reactive-state';\nexport default function NotFoundStatus({projectId}:{projectId:string}){\n const [value,setValue]=useReactiveState<string>(projectId);\n return <section><button onClick={()=>setValue('next')}>{value}</button></section>;\n}\n",
      'app/boards/[projectId]/page.tsx':
        "import {notFound} from 'next/navigation';export default function Page(){notFound();}\n",
      'app/boards/[projectId]/not-found.tsx':
        'import NotFoundStatus from \'@/components/not-found-status.reactive\';export default function NotFound(){return <NotFoundStatus projectId="p1"/>;}\n',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('sparse Array.from identity undefined', () => {
  const { apps, compile } = compilerApplications();

  it('keeps an identity-mapped hole as undefined data', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        'function frames(error:Error){return Array.from([,error],value=>value)[0]?.stack??"fixed";}',
        'export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error("ours"))).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('sparse Array.from nonconstructor tail', () => {
  const { apps, compile } = compilerApplications();

  it('keeps a throwing ignored argument ahead of the mapper result', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        'function frames(error:Error){return Array.from([,],()=>error,new (Array.from as unknown as new()=>unknown)())[0]!.stack;}',
        'export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error("ours"))).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('typed native Error initializer words', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the message supplied by a direct Error initializer', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        'function words(){const {message}:Error=new Error("ours");return message;}',
        "export function normalizeFilter(value:string):TodoFilter{return words().length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('noncoercing constructor message comparison', () => {
  const { apps, compile } = compilerApplications();

  it('keeps written message words selected by strict identity', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        'class Failure extends Error{constructor(error:Error){super(error===undefined?"missing":"present");}}function frames(error:Error){return new Failure(error).message;}',
        'export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error("ours"))).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('whole unknown conditional distribution', () => {
  const { apps, compile } = compilerApplications();

  it('keeps a whole unknown argument on its data branch', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        'type Select<T>=T extends string?Error:{stack:string};type Failure=Select<unknown|string>;function frames(value:Failure){return value.stack??"";}',
        "export function normalizeFilter(value:string):TodoFilter{return String(frames({stack:\"fixed\"})).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('numeric Omit key identity keeps data', () => {
  const { apps, compile } = compilerApplications();

  it('removes the matching numeric key before an ordinary data replacement', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        'type Failure=Omit<{0:Error},0>&{0:{stack:string}};function frames(value:Failure){return value[0].stack;}',
        "export function normalizeFilter(value:string):TodoFilter{return frames({0:{stack:'fixed'}}).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('identity mapped numeric omission data', () => {
  const { apps, compile } = compilerApplications();

  it('retains existing mapped source transparency for a matching key omission', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        'type Copy<T>={[P in keyof T]:T[P]};type Failure=Omit<Copy<{0:Error}>,0>&{0:{stack:string}};function frames(value:Failure){return value[0].stack;}',
        "export function normalizeFilter(value:string):TodoFilter{return frames({0:{stack:'fixed'}}).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('filter defaults retain selected data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the first compacted ordinary data slot', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'function frames(error:Error){return [,{stack:"fixed"},error].filter((value:Error|{stack:string}|undefined=(()=>undefined)())=>true)[0]!.stack;}',
        'export function normalizeFilter(value:string):TodoFilter{return frames(new Error("ours")).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('date join separator render admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'utc separator remains shared',
      value: "['a','b'].join(new Date(0).toUTCString())",
      private: false,
    },
  ])('$what', async ({ value, private: privateRender }) => {
    const app = await application({
      'controls/widget.tsx': `'use client';\nexport function Widget(){return <p>{${value}}</p>;}`,
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { Widget } from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');
    const found = {
      refusals: compiled.refusals,
      shared: board?.shared,
      private: board?.private !== undefined,
    };
    const expected = { refusals: [], shared: !privateRender, private: privateRender };

    expect(found).toStrictEqual(expected);
  });
});

describe('callable metadata data branch', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the exact Function length data branch', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'type Data={stack:string};type Failure={():string} extends {length:number}?Data:Error;function frames(value:Failure){return value.stack;}',
        'export function normalizeFilter(value:string):TodoFilter{return frames({stack:"fixed"}).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('absent finally data admission', () => {
  const { apps, compile } = compilerApplications();

  it('keeps ordinary fulfilled data', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'async function frames(){return(await Promise.resolve({stack:"fixed"}).finally()).stack;}',
        'export function normalizeFilter(value:string):TodoFilter{return String(frames()).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('typepair empty admits data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps data selected by an empty discriminant', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        "type Failure=({kind:'a'}&{kind:'b'}) extends {missing:number}?{stack:string}:Error;function frames(value:Failure){return value.stack;}",
        'export function normalizeFilter(value:string):TodoFilter{return frames({stack:"fixed"}).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('typepair awaited data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps a noncallable then object as data', async () => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        'type Failure=Awaited<{then:number;error:{stack:string}}>;function frames(value:Failure){return value.error.stack;}',
        'export function normalizeFilter(value:string):TodoFilter{return frames({then:1,error:{stack:"fixed"}}).length>40?"all":value==="active"||value==="done"?value:"all";}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('native utility unknown extract data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps ordinary data', async () => {
    const app = await application({
      'domain/todo-filter.ts':
        'import type { TodoFilter } from \'@/navigation\';\ntype Selected=Extract<unknown|string,string>;type Failure=Selected extends never?{stack:string}:Error;function frames(value:Failure){return value.stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames({stack:"fixed"})).length>40?"all":value==="active"||value==="done"?value:"all";}',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('native utility unknown exclude data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps ordinary data', async () => {
    const app = await application({
      'domain/todo-filter.ts':
        'import type { TodoFilter } from \'@/navigation\';\ntype Selected=Exclude<unknown|string,string>;type Failure=Selected extends never?Error:{stack:string};function frames(value:Failure){return value.stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames({stack:"fixed"})).length>40?"all":value==="active"||value==="done"?value:"all";}',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('native utility boolean exclude data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps ordinary data', async () => {
    const app = await application({
      'domain/todo-filter.ts':
        'import type { TodoFilter } from \'@/navigation\';\ntype Selected=Exclude<boolean,true|false>;type Failure=Selected extends never?{stack:string}:Error;function frames(value:Failure){return value.stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames({stack:"fixed"})).length>40?"all":value==="active"||value==="done"?value:"all";}',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('native utility boolean extract data', () => {
  const { apps, compile } = compilerApplications();

  it('keeps ordinary data', async () => {
    const app = await application({
      'domain/todo-filter.ts':
        'import type { TodoFilter } from \'@/navigation\';\ntype Selected=Extract<boolean,true>;type Failure=Selected extends true?{stack:string}:Error;function frames(value:Failure){return value.stack;}\nexport function normalizeFilter(value:string):TodoFilter{return String(frames({stack:"fixed"})).length>40?"all":value==="active"||value==="done"?value:"all";}',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('borrowed Date parser render admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'local parser is request specific',
      value: 'String(Date.parse.call(null,"2020-01-01T00:00"))',
      private: true,
    },
  ])('$what', async ({ value, private: privateRender }) => {
    const app = await application({
      'controls/widget.tsx': `'use client';\nexport function Widget(){return <p>{${value}}</p>;}`,
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { Widget } from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');
    const found = {
      refusals: compiled.refusals,
      shared: board?.shared,
      private: board?.private !== undefined,
    };
    const expected = { refusals: [], shared: !privateRender, private: privateRender };

    expect(found).toStrictEqual(expected);
  });
});

/** What a route middleware is refused for where it copies a collection both of its parts read. */
const COPIED_BY_BOTH =
  'A constant both the guard and the host read (`decision`) may hold an object or a list';

describe('readonly native slice middleware', () => {
  const { apps, compile } = compilerApplications();

  it('keeps readonly slice middleware', async () => {
    const app = await application({
      'app/boards/[projectId]/middleware.ts':
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\nvoid decision.slice();\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    });
    apps.push(app);

    expect(compile(app).refusals.map((item) => item.reason)).toStrictEqual([
      expect.stringContaining(COPIED_BY_BOTH),
    ]);
  });
});

describe('borrowed array Date conversion render admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'borrowed String data remains shared',
      value: 'String.call(null,"fixed")',
      private: false,
    },
    {
      what: 'borrowed ISO array remains shared',
      value: "Array.prototype.join.call([new Date(0).toISOString()],'')",
      private: false,
    },
  ])('$what', async ({ value, private: privateRender }) => {
    const app = await application({
      'controls/widget.tsx': `'use client';\nexport function Widget(){return <p>{${value}}</p>;}`,
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { Widget } from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');
    const found = {
      refusals: compiled.refusals,
      shared: board?.shared,
      private: board?.private !== undefined,
    };
    const expected = { refusals: [], shared: !privateRender, private: privateRender };

    expect(found).toStrictEqual(expected);
  });
});

describe('array Date addition assignment sharing admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'ISO array addition assignment stays shared',
      source: "let text='';text += [new Date(0).toISOString()];",
      private: false,
    },
  ])('$what', async (row) => {
    const app = await application({
      'controls/widget.tsx': [
        "'use client';",
        'export function Widget(){',
        row.source,
        'return <p>{text}</p>;',
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(compiled.refusals).toStrictEqual([]);
    expect(board?.shared).toBe(!row.private);
    expect(board?.private !== undefined).toBe(row.private);
  });
});

describe('mutable array Date binary addition sharing admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'mutable scalar array binary text stays shared',
      source: "let text='';let values=[1,'x',true];",
      expression: 'text+values',
      private: false,
    },
  ])('$what', async (row) => {
    const app = await application({
      'controls/widget.tsx': [
        "'use client';",
        'export function Widget(){',
        row.source,
        ['return <p>{', row.expression, '}</p>;'].join(''),
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(compiled.refusals).toStrictEqual([]);
    expect(board?.shared).toBe(!row.private);
    expect(board?.private !== undefined).toBe(row.private);
  });
});

describe('bound Intl formatter clock sharing admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([{ what: 'omitted bound date stays private', date: '', private: true }])(
    '$what',
    async (row) => {
      const app = await application({
        'controls/widget.tsx': [
          "'use client';",
          'export function Widget(){return <p>{JSON.stringify(',
          `Intl.DateTimeFormat.prototype.formatToParts.bind(new Intl.DateTimeFormat('en-US',{timeZone:'UTC',timeStyle:'medium'})${row.date})()`,
          ')}</p>;}',
        ].join('\n'),
        'app/boards/layout.tsx': [
          "import type {ReactNode} from 'react';",
          "import {Widget} from '@/controls/widget';",
          'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
        ].join('\n'),
      });
      apps.push(app);
      const compiled = compile(app);
      const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
        routes: { route: string; shared: boolean; private?: string }[];
      };
      const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

      expect(compiled.refusals).toStrictEqual([]);
      expect(board?.shared).toBe(!row.private);
      expect(board?.private !== undefined).toBe(row.private);
    },
  );
});

describe('readonly native reordering middleware', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      id: 'reversed-fresh-wrapper-slot-write',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.toReversed()[0]={allowed:true};\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
    {
      id: 'readonly-toSorted-quiet-two-items',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false},{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\nvoid decision.toSorted();\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
  ])('$id', async ({ refused, source: middlewareSource }) => {
    const app = await application({ 'app/boards/[projectId]/middleware.ts': middlewareSource });
    apps.push(app);

    const copied = compile(app).refusals.map((item) => item.reason.includes(COPIED_BY_BOTH));

    expect(copied).toStrictEqual(refused ? [true] : []);
  });
});

describe('mutable Date text consumer sharing admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'mutable ISO data arrays stay shared',
      body: 'let dates=[new Date(0).toISOString()];',
      expression: 'String(dates)',
      private: false,
    },
  ])('$what', async (row) => {
    const app = await application({
      'controls/widget.tsx': [
        "'use client';",
        'export function Widget(){',
        row.body,
        ['return <p>{', row.expression, '}</p>;'].join(''),
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(compiled.refusals).toStrictEqual([]);
    expect(board?.shared).toBe(!row.private);
    expect(board?.private !== undefined).toBe(row.private);
  });
});

describe('native raw tag Date array sharing admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'native raw unconsumed Date array stays shared',
      body: 'let dates=[new Date(0)];',
      expression: "String.raw({raw:['fixed']},dates)",
      private: false,
    },
  ])('$what', async (row) => {
    const app = await application({
      'controls/widget.tsx': [
        "'use client';",
        'export function Widget(){',
        row.body,
        ['return <p>{', row.expression, '}</p>;'].join(''),
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(compiled.refusals).toStrictEqual([]);
    expect(board?.shared).toBe(!row.private);
    expect(board?.private !== undefined).toBe(row.private);
  });
});

describe('native raw earlier array Date sharing admission', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      what: 'only primitive raw arrays keep shared data',
      body: '',
      expression: `String.raw\`\${[1]}\${['x']}\``,
      private: false,
    },
  ])('$what', async (row) => {
    const app = await application({
      'controls/widget.tsx': [
        "'use client';",
        'export function Widget(){',
        row.body,
        ['return <p>{', row.expression, '}</p>;'].join(''),
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(compiled.refusals).toStrictEqual([]);
    expect(board?.shared).toBe(!row.private);
    expect(board?.private !== undefined).toBe(row.private);
  });
});

describe('authorization boundary without guards', () => {
  const { apps, compile } = compilerApplications();

  it.each(['forbidden', 'unauthorized'])('keeps %s roots outside guards', async (kind) => {
    const app = await application({
      '../next.config.mjs': 'export default {experimental:{authInterrupts:true}};\n',
      'components/boundary-status.reactive.tsx':
        "import {useReactiveState} from '@arkorlab/reactive-state';\nexport default function BoundaryStatus({projectId}:{projectId:string}){\n const [value,setValue]=useReactiveState<string>(projectId);\n return <section><button onClick={()=>setValue('next')}>{value}</button></section>;\n}\n",
      'app/boards/[projectId]/page.tsx': `import {${kind}} from 'next/navigation';export default function Page(){${kind}();}\n`,
      [`app/boards/[projectId]/${kind}.tsx`]:
        'import BoundaryStatus from \'@/components/boundary-status.reactive\';export default function Boundary(){return <BoundaryStatus projectId="p1"/>;}\n',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('readonly native toSpliced middleware', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      id: 'spliced-readonly-copy-pin',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\nvoid decision.toSpliced()[0]!.allowed;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
    {
      id: 'spliced-fresh-slot-pin',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\nconst copy=decision.toSpliced();copy[0]={allowed:true};\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
  ])('$id', async ({ refused, source: middlewareSource }) => {
    const app = await application({ 'app/boards/[projectId]/middleware.ts': middlewareSource });
    apps.push(app);

    const copied = compile(app).refusals.map((item) => item.reason.includes(COPIED_BY_BOTH));

    expect(copied).toStrictEqual(refused ? [true] : []);
  });
});

describe('readonly native copied middleware', () => {
  const { apps, compile } = compilerApplications();

  it('concat-fresh-argument-slot', async () => {
    const app = await application({
      'app/boards/[projectId]/middleware.ts':
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\n\nawait requirePublishedProject(params.projectId);\ndecision.concat([{allowed:false}])[1]!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
    });
    apps.push(app);

    expect(compile(app).refusals.map((item) => item.reason)).toStrictEqual([
      expect.stringContaining(COPIED_BY_BOTH),
    ]);
  });
});

describe('readonly native iterator middleware', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      id: 'fresh-result-value-replacement',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nawait requirePublishedProject(params.projectId);\nconst result=decision.values().next();result.value={allowed:false};result.value!.allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
    {
      id: 'readonly-native-result',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nawait requirePublishedProject(params.projectId);\nvoid decision.values().next().value!.allowed;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
  ])('$id', async ({ refused, source: middlewareSource }) => {
    const app = await application({ 'app/boards/[projectId]/middleware.ts': middlewareSource });
    apps.push(app);

    const copied = compile(app).refusals.map((item) => item.reason.includes(COPIED_BY_BOTH));

    expect(copied).toStrictEqual(refused ? [true] : []);
  });
});

describe('readonly native entry iterator middleware', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      id: 'fresh-entry-payload-replacement',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nawait requirePublishedProject(params.projectId);\nconst pair=decision.entries().next().value!;pair[1]={allowed:false};pair[1].allowed=true;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
    {
      id: 'readonly-whole-entry-pair',
      source:
        "import type {RouteMiddleware} from '@arkorlab/reactive-state/server';\nimport {requirePublishedProject} from '@/publication';\nexport default (async({params},next)=>{\nconst decision=[{allowed:false}];\nawait requirePublishedProject(params.projectId);\nconst pair=decision.entries().next().value!;void pair;\nconst response=await next();\nresponse.headers.set('X-Decision',String(decision[0]!.allowed));\nreturn response;\n}) satisfies RouteMiddleware<{projectId:string}>;\n",
      refused: true,
      nativeExpected: 'false',
    },
  ])('$id', async ({ refused, source: middlewareSource }) => {
    const app = await application({ 'app/boards/[projectId]/middleware.ts': middlewareSource });
    apps.push(app);

    const copied = compile(app).refusals.map((item) => item.reason.includes(COPIED_BY_BOTH));

    expect(copied).toStrictEqual(refused ? [true] : []);
  });
});

describe('rendered client multipart constructions', () => {
  const { apps, compile } = compilerApplications();

  it.each([{ expression: "new FormData().has('name') ? 'yes' : 'no'", privateRender: false }])(
    'keeps the construction boundary private: $privateRender',
    async ({ expression, privateRender }) => {
      const app = await application({
        'controls/widget.tsx': `'use client'; export function Widget(){return <p>{${expression}}</p>;}`,
        'app/boards/layout.tsx': [
          "import type {ReactNode} from 'react';",
          "import {Widget} from '@/controls/widget';",
          'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
        ].join('\n'),
      });
      apps.push(app);
      const compiled = compile(app);
      const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
        routes: { route: string; shared: boolean; private?: string }[];
      };
      const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

      expect({
        refusals: compiled.refusals,
        shared: board?.shared,
        private: board?.private !== undefined,
      }).toStrictEqual({ refusals: [], shared: !privateRender, private: privateRender });
    },
  );
});

describe('native multipart constructor aliases', () => {
  const { apps, compile } = compilerApplications();

  it.each([{ body: "'fixed'", privateRender: false }])(
    'preserves native alias body identity: $privateRender',
    async ({ body, privateRender }) => {
      const app = await application({
        'controls/widget.tsx': `'use client'; export function Widget(){const BodyResponse=Response;return <p>{new BodyResponse(${body}).headers.get('content-type')}</p>;}`,
        'app/boards/layout.tsx': [
          "import type {ReactNode} from 'react';",
          "import {Widget} from '@/controls/widget';",
          'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
        ].join('\n'),
      });
      apps.push(app);
      const compiled = compile(app);
      const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
        routes: { route: string; shared: boolean; private?: string }[];
      };
      const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

      expect({
        refusals: compiled.refusals,
        shared: board?.shared,
        private: board?.private !== undefined,
      }).toStrictEqual({ refusals: [], shared: !privateRender, private: privateRender });
    },
  );
});

describe('native string concat Date conversion', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { source: `export function Widget(){return <p>{''.concat('fixed')}</p>;}`, private: false },
  ])('retains a native concat text input $private', async (row) => {
    const app = await application({
      'controls/widget.tsx': `'use client';\n${row.source}`,
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect({
      refusals: compiled.refusals,
      shared: board?.shared,
      private: board?.private !== undefined,
    }).toStrictEqual({ refusals: [], shared: !row.private, private: row.private });
  });
});

describe('native DurationFormat default locale', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { locale: '', privateRender: true },
    { locale: "'en-US'", privateRender: false },
  ])('retains the native locale boundary: $privateRender', async ({ locale, privateRender }) => {
    const app = await application({
      'controls/widget.tsx': `'use client'; export function Widget(){return <p>{new Intl.DurationFormat(${locale}).format({hours:1})}</p>;}`,
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect({
      refusals: compiled.refusals,
      shared: board?.shared,
      private: board?.private !== undefined,
    }).toStrictEqual({ refusals: [], shared: !privateRender, private: privateRender });
  });
});

describe('parallel slot default main pins', () => {
  const { apps, compile } = compilerApplications();

  it('keeps an unguarded plain default accepted', async () => {
    const app = await application({
      'app/boards/[projectId]/page.tsx': 'export default function Page(){return <p>plain</p>;}\n',
      'app/boards/page.tsx': 'export default function Page(){return <p>plain</p>;}\n',
      'app/boards/layout.tsx':
        "import type {ReactNode} from 'react';export default function Layout({children,panel}:{children:ReactNode;panel:ReactNode}){return <section>{children}{panel}</section>;}\n",
      'components/slot-status.reactive.tsx':
        "import {useReactiveState} from '@arkorlab/reactive-state';export default function SlotStatus({projectId}:{projectId:string}){const [value,setValue]=useReactiveState<string>(projectId);return <section><button onClick={()=>setValue('next')}>{value}</button></section>;}\n",
      'app/boards/@panel/default.tsx': 'export default function Page(){return <p>plain</p>;}\n',
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('native string padding Date conversion', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { source: `export function Widget(){return <p>{''.padStart(5,'fixed')}</p>;}`, private: false },
  ])('retains a native padding fill input $private', async (row) => {
    const app = await application({
      'controls/widget.tsx': `'use client';\n${row.source}`,
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect({
      refusals: compiled.refusals,
      shared: board?.shared,
      private: board?.private !== undefined,
    }).toStrictEqual({ refusals: [], shared: !row.private, private: row.private });
  });
});

describe('native string replacement Date conversion', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { source: `export function Widget(){return <p>{''.replace('','fixed')}</p>;}`, private: false },
  ])('retains a native replacement text input $private', async (row) => {
    const app = await application({
      'controls/widget.tsx': `'use client';\n${row.source}`,
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';",
        "import {Widget} from '@/controls/widget';",
        'export default function Layout({children}:{children:ReactNode}){return <section><Widget/>{children}</section>;}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      routes: { route: string; shared: boolean; private?: string }[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect({
      refusals: compiled.refusals,
      shared: board?.shared,
      private: board?.private !== undefined,
    }).toStrictEqual({ refusals: [], shared: !row.private, private: row.private });
  });
});
