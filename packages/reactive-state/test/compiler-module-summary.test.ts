import path from 'node:path';

import type { SourceFile } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { loadsOf, requiredOf, staticImportsOf } from '../src/compiler/imported-modules.ts';
import { compileApp } from '../src/compiler/index.ts';
import { dependenciesOf, directiveOf, holdsRunTime } from '../src/compiler/module-dependencies.ts';
import { type StateHolder, stateHoldersOf, stateIn } from '../src/compiler/module-state.ts';
import { moduleSummary } from '../src/compiler/module-summary.ts';
import { Modules } from '../src/compiler/modules.ts';
import { isScript, openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * What one module's own syntax says of it (`module-summary.ts`), which `Modules` and `Reach` read in
 * place of walking the module again, and what a module holds state by (`module-state.ts`), asked of
 * a reading in the order it was asked before the summary held what may hold state: which names
 * `built` is asked of, and in which order, decides which other modules a compile parses, and the
 * build's id hashes each.
 */

const FIXTURES = path.resolve(import.meta.dirname, '../../../fixtures');

/** The names the fixtures hold their database by, as the table's reading takes them. */
const HANDLES: ReadonlySet<string> = new Set(['db']);

/** What `stateIn` answers of `sourceFile`, with each name `built` was asked of, in order. */
function heldAndAsked(
  sourceFile: SourceFile,
  handles: ReadonlySet<string>,
  answer: (name: string) => boolean,
): readonly [string | undefined, readonly string[]] {
  const asked: string[] = [];
  const held = stateIn(sourceFile, {
    built: (name) => {
      asked.push(name);
      return answer(name);
    },
    handles,
  });
  return [held, asked];
}

interface Fixture {
  readonly name: string;
  readonly src: string;
  readonly app: string;
  readonly share?: false;
  /** Of modules of the fixture's own the compile reads: what each holds state by, and what is asked. */
  readonly held: Readonly<Record<string, readonly [string, readonly string[]]>>;
}

/**
 * Modules of the fixture's own that a compile of it reads, with what each holds state by under a
 * fixed reading — the database held by `db`, and nothing a builder made — and the names `built` was
 * asked of: `orm` of `db.ts`, asked as its value has a builder's shape, holds state where `db`, a
 * handle, is asked nothing. The rows name the modules they pin and no others, so that a module a
 * fixture gains breaks none of them.
 */
const TABLE: readonly Fixture[] = [
  {
    app: 'src/app',
    held: {
      'src/app/api/fixture/shared-child-counts/route.ts': ['COUNTS', ['COUNTS']],
      'src/app/error.tsx': ['SAID', []],
      'src/app/layout.tsx': ['metadata', []],
      'src/db.ts': ['orm', ['orm']],
      'src/delivery-navigation.ts': ['HUB_DESTINATIONS', []],
      'src/fixture/session-buttons.tsx': ['USERS', []],
      'src/schema.ts': ['projects', ['projects']],
    },
    name: 'next-project-todo',
    src: 'src',
  },
  {
    app: 'app',
    held: {
      'app/layout.tsx': ['metadata', []],
      'components/session-buttons.tsx': ['USERS', []],
      'db.ts': ['orm', ['orm']],
      'schema.ts': ['counters', ['counters']],
    },
    name: 'next-reactive-state',
    src: 'reactive',
  },
  {
    app: 'src/app',
    held: {
      'src/db.ts': ['orm', ['orm']],
      'src/permissions.ts': ['RANK', []],
      'src/schema.ts': ['projects', ['projects']],
    },
    name: 'next-reactive-d1',
    share: false,
    src: 'src',
  },
  {
    app: 'src/app',
    held: {
      'src/db.ts': ['orm', ['orm']],
      'src/permissions.ts': ['RANK', []],
      'src/schema.ts': ['projects', ['projects']],
    },
    name: 'next-reactive-drizzle',
    share: false,
    src: 'src',
  },
];

interface Holding {
  readonly id: string;
  readonly source: string;
  /** What the summary says may hold state (`stateHoldersOf`). */
  readonly holders: readonly StateHolder[];
  readonly handles?: readonly string[];
  /** The names `built` holds of; of none, where not given. */
  readonly built?: readonly string[];
  readonly held: string | undefined;
  readonly asked: readonly string[];
}

/** One row of each kind of what may hold state, and of what a reading settles of it. */
const HOLDINGS: readonly Holding[] = [
  {
    asked: [],
    held: undefined,
    holders: [],
    id: 'settled-constants',
    source: "export const LABEL = 'x';\nexport const LIMIT = 3 * 2;\nexport const f = () => 1;\n",
  },
  {
    asked: [],
    handles: ['db'],
    held: 'box',
    holders: [
      { built: 'handle', database: 'db', names: ['handle'] },
      { built: undefined, database: 'db', names: ['todos'] },
      { built: undefined, database: undefined, names: ['box'] },
    ],
    id: 'handle-read-asks-nothing',
    source: "const handle = db;\nconst todos = db.todos;\nexport const box = { viewer: '' };\n",
  },
  {
    asked: ['handle'],
    held: 'handle',
    holders: [
      { built: 'handle', database: 'db', names: ['handle'] },
      { built: undefined, database: 'db', names: ['todos'] },
    ],
    id: 'no-handle-asks-built-of-its-shape',
    source: 'const handle = db;\nconst todos = db.todos;\n',
  },
  {
    asked: ['todos'],
    built: ['todos', 'after'],
    held: 'rows',
    holders: [
      { built: 'todos', database: undefined, names: ['todos'] },
      { built: undefined, database: undefined, names: ['rows'] },
      { built: 'after', database: undefined, names: ['after'] },
    ],
    id: 'builder-shape-asked-alone',
    source:
      "const todos = sqliteTable('todos', {});\nconst rows = [todos];\nconst after = sqliteTable('after', {});\n",
  },
  {
    asked: ['projects', 'rest'],
    built: ['projects', 'todos'],
    handles: ['todos'],
    held: 'rest',
    holders: [{ names: ['projects', 'todos', 'rest'], taken: true }],
    id: 'pattern-of-keys-asked-per-name',
    source: "import * as schema from './schema';\nconst { projects, todos, ...rest } = schema;\n",
  },
  {
    asked: [],
    built: ['a', 'first'],
    held: 'a',
    holders: [
      { names: ['a'], taken: false },
      { names: ['first'], taken: false },
    ],
    id: 'other-patterns-ask-nothing',
    source: 'let { a } = schema;\nconst [first] = list;\n',
  },
  {
    asked: [],
    held: 'Counter',
    holders: [{ names: ['Counter'] }, { names: ['default'] }],
    id: 'classes-of-static-state',
    source:
      'export class Plain { method() {} }\nexport class Counter { static count = 0; }\nexport default class { static x = 1; }\n',
  },
  {
    asked: [],
    held: 'Values',
    holders: [{ names: ['Values'] }],
    id: 'namespaces-of-values',
    source:
      'namespace Types { export interface A {} }\nnamespace Values { export const x = 1; }\ndeclare namespace Declared { const y: number; }\n',
  },
  {
    asked: [],
    handles: ['cached'],
    held: 'i',
    holders: [{ names: ['cached'] }, { names: ['i'] }],
    id: 'hoisted-vars',
    source: 'if (ready) { var cached = 1; }\nfor (var i = 0; i < 1; i++) {}\n',
  },
  {
    asked: [],
    handles: ['db'],
    held: undefined,
    holders: [{ database: 'db', names: ['default'] }],
    id: 'default-export-of-a-table',
    source: 'export default db.todos;\n',
  },
  {
    asked: [],
    held: 'default',
    holders: [{ database: undefined, names: ['default'] }],
    id: 'default-export-of-an-object',
    source: "export default { viewer: '' };\n",
  },
  {
    asked: [],
    held: undefined,
    holders: [],
    id: 'default-export-of-a-name-or-text',
    source: "const box = 1;\nexport default box;\nexport = 'x';\n",
  },
];

/** A module of each extraction the summary carries apart, and what each answers of it. */
const EXTRACTIONS = [
  {
    // An import of types alone, an import of `@arkorlab/reactive-state` by inline types alone, a load in an
    // effect's callback — code of the browser's alone — and a literal `import()`.
    dependencies: [
      { specifier: './row', typeOnly: true },
      { specifier: '@arkorlab/reactive-state', typeOnly: true },
      { specifier: 'react', typeOnly: false },
      { specifier: './helper', typeOnly: false },
      { specifier: './shape', typeOnly: true },
      { specifier: './lazy', typeOnly: false },
      { specifier: './browser-only', typeOnly: false },
      { specifier: './effect-load', typeOnly: false },
    ],
    directive: undefined,
    holdsRunTime: true,
    id: 'kinds-of-imports',
    imports: [
      { names: [], specifier: '@arkorlab/reactive-state', types: ['Hook'] },
      { names: ['useEffect'], specifier: 'react' },
      { form: 'again', names: ['helper'], specifier: './helper' },
    ],
    loads: [{ form: 'loaded', names: ['*'], specifier: './lazy' }],
    required: [],
    source: [
      "import type { Row } from './row';",
      "import { type Hook } from '@arkorlab/reactive-state';",
      "import { useEffect } from 'react';",
      "export { helper } from './helper';",
      "export type { Shape } from './shape';",
      "export const lazy = import('./lazy');",
      'export function usePanel(row: Row, hook: Hook): void {',
      '  useEffect(() => {',
      "    require('./browser-only');",
      "    void import('./effect-load');",
      '  }, [row, hook]);',
      '}',
      '',
    ].join('\n'),
  },
  {
    dependencies: [{ specifier: './legacy', typeOnly: false }],
    directive: 'use client',
    holdsRunTime: true,
    id: 'client-module-of-require',
    imports: [],
    loads: [],
    required: ['./legacy'],
    source: "'use client';\nconst legacy = require('./legacy');\nexport const value = legacy;\n",
  },
  {
    dependencies: [{ specifier: './db', typeOnly: false }],
    directive: 'use server',
    holdsRunTime: false,
    id: 'server-module',
    imports: [{ names: ['db'], specifier: './db' }],
    loads: [],
    required: [],
    source:
      "'use server';\nimport { db } from './db';\nexport async function save(): Promise<void> {}\n",
  },
] as const;

describe('the module summary', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(TABLE)('$name: state of the modules read', ({ app, held, name, share, src }) => {
    const root = path.join(FIXTURES, name);
    const compiled = compileApp({
      api,
      appDir: path.join(root, app),
      outDir: path.join(root, '.reactive'),
      srcDir: path.join(root, src),
      ...(share !== undefined && { share }),
    });
    const found: Record<string, readonly [string | undefined, readonly string[]]> = {};
    for (const [file, text] of compiled.reads) {
      const relative = path.relative(root, file);
      if (!isScript(file) || !Object.hasOwn(held, relative)) continue;
      using parsed = parseModule(api, file, text);
      found[relative] = heldAndAsked(parsed.sourceFile, HANDLES, () => false);
    }

    expect(compiled.refusals).toStrictEqual([]);
    expect(found).toStrictEqual(held);
  });

  it.each(HOLDINGS)('$id', ({ asked, built = [], handles = [], held, holders, source }) => {
    using parsed = parseModule(api, 'summary/state.ts', source);
    const answers = new Set(built);

    expect(moduleSummary(parsed.sourceFile).state).toStrictEqual(holders);
    expect(stateHoldersOf(parsed.sourceFile)).toStrictEqual(holders);
    expect(
      heldAndAsked(parsed.sourceFile, new Set(handles), (name) => answers.has(name)),
    ).toStrictEqual([held, asked]);
  });

  it('built-asked-in-order-and-no-further', () => {
    const source = [
      "import * as schema from './schema';",
      "const LABEL = 'settled';",
      'const handle = db;',
      "const todos = sqliteTable('todos', {});",
      'const { projects, tasks, ...others } = schema;',
      "export const box = { viewer: '' };",
      "const later = sqliteTable('later', {});",
      '',
    ].join('\n');
    using parsed = parseModule(api, 'summary/order.ts', source);
    const handles = new Set(['db', 'tasks']);

    // `handle` reads the database by a handle, and `tasks` is one: `built` is asked of neither;
    // `others`, which `built` does not hold of, is the first state, and nothing past it is asked.
    expect(
      heldAndAsked(parsed.sourceFile, handles, (name) => name === 'todos' || name === 'projects'),
    ).toStrictEqual(['others', ['todos', 'projects', 'others']]);
    // Where `built` holds of `others` too, `box`, of no builder's shape, is asked nothing.
    expect(heldAndAsked(parsed.sourceFile, handles, (name) => name !== 'later')).toStrictEqual([
      'box',
      ['todos', 'projects', 'others'],
    ]);
  });

  it.each(EXTRACTIONS)('$id: extractions', (row) => {
    using parsed = parseModule(api, 'summary/extractions.ts', row.source);
    const { sourceFile } = parsed;
    const summary = moduleSummary(sourceFile);

    expect(summary).toBe(moduleSummary(sourceFile));
    expect({
      dependencies: summary.dependencies,
      directive: summary.directive,
      holdsRunTime: summary.holdsRunTime,
      imports: summary.imports,
      loads: summary.loads,
      required: summary.required,
    }).toStrictEqual({
      dependencies: row.dependencies,
      directive: row.directive,
      holdsRunTime: row.holdsRunTime,
      imports: row.imports,
      loads: row.loads,
      required: row.required,
    });
    expect({
      dependencies: dependenciesOf(sourceFile),
      directive: directiveOf(sourceFile),
      holdsRunTime: holdsRunTime(sourceFile),
      imports: staticImportsOf(sourceFile),
      loads: loadsOf(sourceFile),
      required: requiredOf(sourceFile),
    }).toStrictEqual({
      dependencies: row.dependencies,
      directive: row.directive,
      holdsRunTime: row.holdsRunTime,
      imports: row.imports,
      loads: row.loads,
      required: row.required,
    });
  });

  it('modules-summary-reads-no-module', () => {
    using parsed = parseModule(api, 'summary/read.ts', EXTRACTIONS[0].source);
    using modules = new Modules(api, path.join(FIXTURES, 'next-project-todo', 'src'));
    const spies = [
      vi.spyOn(Modules.prototype, 'kindOf'),
      vi.spyOn(Modules.prototype, 'parse'),
      vi.spyOn(Modules.prototype, 'resolve'),
      vi.spyOn(Modules.prototype, 'targetOf'),
    ];
    try {
      const summary = modules.summaryOf(parsed.sourceFile);
      const read = [
        summary.dependencies,
        summary.directive,
        summary.holdsRunTime,
        summary.imports,
        summary.loads,
        summary.required,
        summary.state,
      ];

      expect(summary).toBe(moduleSummary(parsed.sourceFile));
      expect(read).toHaveLength(7);
      expect(spies.map((spy) => spy.mock.calls.length)).toStrictEqual([0, 0, 0, 0]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
