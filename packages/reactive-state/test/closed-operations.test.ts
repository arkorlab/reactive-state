/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- The template literals are JSX source. */
import { realpathSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { isFunctionDeclaration, type Node, type SourceFile } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closedDatabase } from '../src/compiler/closed-database.ts';
import { closedOperations } from '../src/compiler/closed-operations.ts';
import { moduleSummary } from '../src/compiler/module-summary.ts';
import { Modules, type ModuleKind } from '../src/compiler/modules.ts';
import type { Within } from '../src/compiler/readings.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * The closed rules of the operations a module may call (`closed-operations.ts`, with
 * `closed-operation-calls.ts` and `closed-exports.ts`) and of the application's database
 * (`closed-database.ts`), called on parsed sources: each read of an operation that is a call, each
 * that hands it on, each way an import names one through what modules export again, each load of a
 * module whole, and what of a component's browser part runs as it renders; and the database's
 * exports, the names each file holds it and its Drizzle by, what a builder made, and whether the
 * database's module reaches a builder. The modules of operations are `/app/<name>`, each importing
 * the others by `./<name>`; a module's kind is its directive's. What of a browser part runs as it
 * renders is `closed-rendered.test.ts`'s table.
 */

/** The operations module the rows call: three operations, a default among them. */
const ACTIONS =
  "'use server';\nexport async function track() {}\nexport async function drop() {}\nexport default async function save() {}\n";

/** The modules that export the operations again. */
const BARRELS: Readonly<Record<string, string>> = {
  'again.ts': "import { track } from './actions';\nexport { track };",
  'barrel.ts': "export { track } from './actions';",
  'cjs.ts': "import { track } from './actions';\nmodule.exports = track;",
  'cjs-actions.ts': "'use server';\nexports.track = async () => {};",
  'cjs-loading.ts': "exports.actions = require('./actions');",
  'cjs-plain.ts': "import { plain } from './plain';\nexports.track = plain;",
  'cjs-second.ts':
    "import * as plain from './plain';\nimport * as actions from './actions';\nmodule.exports = { actions, plain };",
  'cjs-star.ts': "export * from './cjs';",
  'deep.ts': "export * from './star';",
  'default.ts': "import { track } from './actions';\nexport default track;",
  'more.ts': "'use server';\nexport { track } from './actions';",
  'named.ts':
    "export { track } from './actions';\nconst module = { id: 'named' };\nexport { module };",
  'ns.ts': "export * as actions from './actions';",
  'own.ts': "export function track() {}\nexport * from './actions';",
  'plain.ts': 'export const plain = 1;',
  'star.ts': "export * from './actions';",
};

/** An import of `track`, for the rows of it. */
const TRACK = "import { track } from './actions';\n";

/** A module's code, and the operations it may call as `file#export`, in order; none of none. */
const CALLS: readonly (readonly [string, string, string])[] = [
  ['a call', `${TRACK}export function f() { track(); }`, 'actions.ts#track'],
  [
    'a read handed to a helper',
    `${TRACK}import { run } from 'lib';\nexport function f() { run(track); }`,
    'actions.ts#track',
  ],
  ['a form’s action', `${TRACK}export const F = () => <form action={track} />;`, ''],
  ['a bound action', `${TRACK}export const F = () => <form action={track.bind(null, 1)} />;`, ''],
  [
    'an action of a condition',
    `${TRACK}export const F = (on: boolean) => <form action={on ? track : undefined} />;`,
    '',
  ],
  [
    'an object of actions a prop is handed',
    `${TRACK}import { Panel } from 'ui';\nexport const F = () => <Panel actions={{ save: track }} />;`,
    '',
  ],
  [
    'the action `useActionState` is handed',
    `${TRACK}import { useActionState } from 'react';\nexport function F() { return useActionState(track, 0)[0]; }`,
    '',
  ],
  ['a read of a type', `${TRACK}export let held: typeof track;`, ''],
  ['an import nothing reads', TRACK, ''],
  ['a name declared again', `${TRACK}export function f(track: () => void) { track(); }`, ''],
  [
    'a namespace’s member',
    "import * as a from './actions';\nexport function f() { a.drop(); }",
    'actions.ts#drop',
  ],
  [
    'the default',
    "import save from './actions';\nexport function f() { save(); }",
    'actions.ts#default',
  ],
  [
    'through `export { track } from`',
    "import { track } from './barrel';\nexport function f() { track(); }",
    'actions.ts#track',
  ],
  [
    'TypeScript’s alias of a namespace’s member',
    "import * as a from './actions';\nimport run = a.drop;\nexport function f() { run(); }",
    'actions.ts#*',
  ],
  [
    'through `export *`',
    "import { track } from './star';\nexport function f() { track(); }",
    'actions.ts#track',
  ],
  [
    'through two `export *`',
    "import { track } from './deep';\nexport function f() { track(); }",
    'actions.ts#track',
  ],
  [
    'through `export * as`',
    "import { actions } from './ns';\nexport function f() { actions.drop(); }",
    'actions.ts#drop',
  ],
  [
    'through an import exported again',
    "import { track } from './again';\nexport function f() { track(); }",
    'actions.ts#track',
  ],
  [
    'through a default naming an import',
    "import t from './default';\nexport function f() { t(); }",
    'actions.ts#track',
  ],
  [
    'a name a module exports of its own',
    "import { track } from './own';\nexport function f() { track(); }",
    '',
  ],
  [
    '`import()` of a module',
    "export async function f() { await import('./actions'); }",
    'actions.ts#*',
  ],
  ['`require` of a module', "export function f() { require('./actions'); }", 'actions.ts#*'],
  [
    'a `use server` function only handed on',
    `${TRACK}const save = async () => { 'use server'; await track(); };\nexport const F = () => <form action={save} />;`,
    '',
  ],
  [
    'a `use server` function called',
    `${TRACK}const save = async () => { 'use server'; await track(); };\nexport async function f() { await save(); }`,
    'actions.ts#track',
  ],
  [
    'a module that may export by CommonJS, of the operations it imports, whole',
    "import { track } from './cjs';\nexport function f() { track(); }",
    'actions.ts#*',
  ],
  [
    'a module that exports everything of such a one again',
    "import { track } from './cjs-star';\nexport function f() { track(); }",
    'actions.ts#*',
  ],
  [
    'such a module that loads the operations by `require`',
    "import { actions } from './cjs-loading';\nexport function f() { actions.track(); }",
    'actions.ts#*',
  ],
  [
    'a member of what such a module exports, of the second module it imports',
    "import { actions } from './cjs-second';\nexport function f() { actions.drop(); }",
    'actions.ts#*',
  ],
  [
    'such a module of operations, by any name',
    "import { track } from './cjs-actions';\nexport function f() { track(); }",
    'cjs-actions.ts#track',
  ],
  [
    'a form’s action of such a module',
    "import { track } from './cjs';\nexport const F = () => <form action={track} />;",
    '',
  ],
  [
    'such a module that imports no operation',
    "import { plain } from './plain';\nimport { track } from './cjs-plain';\nexport function f() { track(plain); }",
    '',
  ],
  [
    'a module that names its own `module`',
    "import { track } from './named';\nexport function f() { track(); }",
    'actions.ts#track',
  ],
  ['a module of Client Components', `'use client';\n${TRACK}export function f() { track(); }`, ''],
];

/** A component's code, what of it is read, and the operations it may call; none of none. */
const RENDERED: readonly (readonly [string, string, 'rendered' | 'whole', string])[] = [
  [
    'a handler a component is handed, rendered',
    "import { Panel } from 'ui';\nexport function F() { return <Panel onPick={() => track()} />; }",
    'rendered',
    '',
  ],
  [
    'the same handler, read whole',
    "import { Panel } from 'ui';\nexport function F() { return <Panel onPick={() => track()} />; }",
    'whole',
    'actions.ts#track',
  ],
  [
    'a callback of an array’s method',
    'export function F(items: number[]) { return items.map(() => track()); }',
    'rendered',
    'actions.ts#track',
  ],
  [
    'a callback of an empty list’s method, as nothing is computed',
    'export function F() { return [].map(() => track()); }',
    'rendered',
    'actions.ts#track',
  ],
  [
    'what `useMemo` runs',
    "import { useMemo } from 'react';\nexport function F() { return useMemo(() => track(), []); }",
    'rendered',
    'actions.ts#track',
  ],
  [
    'a function called where it is written',
    'export function F() { return (() => track())(); }',
    'rendered',
    'actions.ts#track',
  ],
  [
    'an effect’s callback',
    "import { useEffect } from 'react';\nexport function F() { useEffect(() => { track(); }, []); return null; }",
    'rendered',
    '',
  ],
];

/** What module the source `text` is, by its directive. */
function kindOf(text: string): ModuleKind {
  if (text.startsWith("'use server'")) {
    return 'operations';
  }
  return text.startsWith("'use client'") ? 'client' : 'shared';
}

/** Of what `operations` answers, each `file#export`, in order. */
function said(operations: ReadonlyMap<string, string>): string {
  return [...operations].map(([file, name]) => `${path.basename(file)}#${name}`).join(' ');
}

/** The body of `sourceFile`'s first function declaration. */
function bodyOf(sourceFile: SourceFile): readonly Node[] {
  const declared = sourceFile.statements.find((each) => isFunctionDeclaration(each));
  return declared?.body === undefined ? [] : [declared.body];
}

describe('the closed rule of the operations a module may call', () => {
  let api: API;
  const retained: Disposable[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    for (const each of retained) {
      each[Symbol.dispose]();
    }
    api[Symbol.dispose]();
  });

  /** What the rule answers of `/app/<asked>` among `sources`, of `within` where given. */
  function calledOf(
    sources: Readonly<Record<string, string>>,
    asked: string,
    within?: (sourceFile: SourceFile) => Within,
  ): string {
    const parsed = new Map<string, SourceFile>();
    const parse = (file: string): SourceFile => {
      let sourceFile = parsed.get(file);
      if (sourceFile === undefined) {
        const module = parseModule(api, file, sources[path.basename(file)] ?? '');
        retained.push(module);
        sourceFile = module.sourceFile;
        parsed.set(file, sourceFile);
      }
      return sourceFile;
    };
    const targetOf = (specifier: string, from: string): string | undefined => {
      const name = path.basename(specifier);
      const known = [name, `${name}.ts`, `${name}.tsx`].find((each) => sources[each] !== undefined);
      return known !== undefined && specifier.startsWith('./')
        ? path.join(path.dirname(from), known)
        : undefined;
    };
    const operationsOf = closedOperations({
      kindOf: (file) => kindOf(sources[path.basename(file)] ?? ''),
      loadedBy: (file) => {
        const { imports, loads, required } = moduleSummary(parse(file));
        return [...[...imports, ...loads].map((each) => each.specifier), ...required];
      },
      parse,
      targetOf,
    });
    const file = `/app/${asked}`;
    const sourceFile = parse(file);
    return said(operationsOf(file, sourceFile, within?.(sourceFile)));
  }

  it.each(CALLS)('calls by %s', (_name, source, called) => {
    expect(calledOf({ 'actions.ts': ACTIONS, ...BARRELS, 'page.tsx': source }, 'page.tsx')).toBe(
      called,
    );
  });

  it('calls what an operations module exports again, and no module of no directive does', () => {
    const sources = { 'actions.ts': ACTIONS, ...BARRELS };

    expect(calledOf(sources, 'more.ts')).toBe('actions.ts#track');
    expect(calledOf(sources, 'barrel.ts')).toBe('');
  });

  it.each(RENDERED)('of a browser part, calls by %s', (_name, source, read, called) => {
    const sources = { 'actions.ts': ACTIONS, 'page.tsx': `${TRACK}${source}` };
    const within = (sourceFile: SourceFile): Within => {
      const body = bodyOf(sourceFile);
      return read === 'whole' ? { nodes: body } : { nodes: [], rendered: body };
    };

    expect(calledOf(sources, 'page.tsx', within)).toBe(called);
  });
});

describe('the closed rule of the application’s database', () => {
  let api: API;
  let root: string;
  /** The application's modules, by their names. */
  let files: Record<'db' | 'other' | 'reader' | 'schema' | 'tables', string>;

  beforeAll(async () => {
    api = openTypeScript();
    const made = await mkdtemp(path.join(os.tmpdir(), 'reactive-state-closed-database-'));
    root = realpathSync(made);
    files = {
      db: path.join(root, 'db.ts'),
      other: path.join(root, 'other.ts'),
      reader: path.join(root, 'reader.ts'),
      schema: path.join(root, 'schema.ts'),
      tables: path.join(root, 'tables.ts'),
    };
    const sources: Record<keyof typeof files, string> = {
      db: "import { reactiveDb } from '@arkorlab/reactive-state/db';\nimport * as schema from './schema';\nexport const { db, orm: client } = await reactiveDb(schema);\n",
      other: 'export const LIST = [1, 2];\n',
      reader:
        "import { db as store, client } from './db';\nimport * as whole from './db';\nimport { todos } from './tables';\nconst alias = store;\nexport const rows = () => [alias.todos, whole, todos];\n",
      schema:
        "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';\nexport const todos = sqliteTable('todos', { id: text('id') });\nexport const LABELS = { open: 'Open' };\n",
      tables: "export { todos } from './schema';\n",
    };
    await Promise.all(
      Object.entries(sources).map(async ([name, text]) =>
        writeFile(files[name as keyof typeof files], text),
      ),
    );
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await rm(root, { force: true, recursive: true });
  });

  /** The rule's answers of the database `db` of `db.ts`, its module reaching the schema. */
  function answersOf(modules: Modules, builds: boolean): ReturnType<typeof closedDatabase> {
    return closedDatabase(modules, {
      builds: (file) => builds && file === files.schema,
      evaluated: (reached) => [...reached, files.schema],
      named: { file: files.db, name: 'db' },
    });
  }

  it('names every export of the database, and those of its Drizzle', () => {
    using modules = new Modules(api, root);
    const { database } = answersOf(modules, true);

    expect(database?.file).toBe(files.db);
    expect([...(database?.exports ?? [])]).toStrictEqual(['db', 'client']);
    expect([...(database?.clients ?? [])]).toStrictEqual(['client']);
  });

  it('reads the names each file holds the database and its Drizzle by', () => {
    using modules = new Modules(api, root);
    const answers = answersOf(modules, true);
    const of = (file: string): SourceFile => modules.parse(file, false).sourceFile;

    expect([...answers.handlesOf(of(files.reader))]).toStrictEqual(['store', 'client', 'alias']);
    expect([...answers.clientsOf(of(files.reader))]).toStrictEqual(['client']);
    expect([...answers.handlesOf(of(files.db))]).toStrictEqual(['db', 'client']);
    expect([...answers.handlesOf(of(files.other))]).toStrictEqual([]);
  });

  it('takes what a builder made, through a module that exports it again', () => {
    using modules = new Modules(api, root);
    const { built } = answersOf(modules, true);

    expect(built(files.schema, 'todos')).toBe(true);
    expect(built(files.reader, 'todos')).toBe(true);
    expect(built(files.schema, 'LABELS')).toBe(false);
    expect(built(files.reader, 'alias')).toBe(false);
  });

  it('reaches a builder of the database’s module where a module it reaches imports one', () => {
    using modules = new Modules(api, root);

    expect(answersOf(modules, true).databaseBuilds()).toBe(true);
    expect(answersOf(modules, false).databaseBuilds()).toBe(false);
  });

  it('answers none of a compile that names no database', () => {
    using modules = new Modules(api, root);
    const answers = closedDatabase(modules, {
      builds: () => true,
      evaluated: (reached) => reached,
      named: undefined,
    });

    const { sourceFile } = modules.parse(files.reader, false);

    expect(answers.database).toBeUndefined();
    expect([...answers.handlesOf(sourceFile)]).toStrictEqual([]);
    expect(answers.databaseBuilds()).toBe(false);
  });
});
