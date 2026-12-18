import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isFunctionDeclaration } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asEvaluated, asRendered } from '../src/compiler/builders.ts';
import { calledIn, type Operation } from '../src/compiler/closed-operation-calls.ts';
import { closedOperations } from '../src/compiler/closed-operations.ts';
import { Modules } from '../src/compiler/modules.ts';
import { type CallEdge, PastCalls } from '../src/compiler/operation-past.ts';
import type { Facts, LibraryRead } from '../src/compiler/reach-facts.ts';
import type { Within } from '../src/compiler/readings.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * Which of the `'use server'` modules a module imports it may call as it runs, read of the module's
 * text alone (`calledIn` of `closed-operation-calls.ts`, and `closed-operations.ts` through the
 * modules that export one again): an operation handed on — in a JSX attribute, as it is or bound,
 * in code of the browser alone, in an export of a module of no directive — is no call, and every
 * other read of it may be one. Here a module of `@/actions/…` is one of operations, and any other
 * is none.
 */

/** A source file of `lines`. */
function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

/** The operations module of the cases, and the names its importers import of it. */
const TRACK = '@/actions/track';
const NAMED = `import { track, untrack } from '${TRACK}';`;
const WHOLE = `import * as actions from '${TRACK}';`;

/** A component of `lines` before it renders `rendered`. */
function rendering(rendered: string, ...lines: readonly string[]): string {
  return file(
    'export default function Panel({ flag, id }: { flag: boolean; id: string }) {',
    ...lines,
    `  return ${rendered};`,
    '}',
  );
}

/** A function of a component's own that opens with `'use server'` and calls `track`. */
const SUBMIT = [
  '  async function submit(): Promise<void> {',
  "    'use server';",
  "    await track('x');",
  '  }',
] as const;

/** A component that gives a form the action `hook`, of what `imported` imports, answers of `handed`. */
function handing(imported: string, hook: string, ...handed: readonly string[]): string {
  return file(
    imported,
    NAMED,
    '',
    rendering(
      '<form action={action} />',
      `  const [count, action] = ${hook}(${handed.join(', ')});`,
    ),
  );
}

/** A module the modules of the cases of what is past a call reach, which `calls` says they may call. */
function edge(name: string, calls?: string): CallEdge {
  return {
    ...(calls !== undefined && { calls }),
    file: `${name}.ts`,
    kind: calls === undefined ? 'server' : 'operations',
  };
}

/** The operations the export `name` of `specifier` names: its own, of a module of `@/actions/…`. */
function operationsOf(specifier: string, name: string): readonly Operation[] {
  return specifier.startsWith('@/actions/') ? [{ file: specifier, name }] : [];
}

/** The member of a module whole an export names: none, as no module of these cases exports one so. */
function memberOf(): undefined {
  // No module of `@/actions/…` exports a module whole under a name.
}

/** What an importer may call: by the operations module, the export — `*` for the module whole. */
type Calls = readonly (readonly [string, string])[];

const NONE: Calls = [];

/**
 * How many operations a module exports through the modules it exports whole, in the cases of time:
 * a few and four times as many, of which a read that asks each module once asks four times as much,
 * and one that asks each module of each name sixteen times. `grouped` is how many a module of the
 * nested case exports whole, each a module that exports as many operations' modules whole.
 */
const STARRED = { few: 36, grouped: 6, many: 144, slack: 1.5 } as const;

/** A `'use server'` module of one operation, `name`. */
function operation(name: string): string {
  return file(
    "'use server';",
    '',
    `export async function ${name}(id: string): Promise<string> {`,
    '  return id;',
    '}',
  );
}

/** A module that calls each of `names`, which it imports of `./actions`. */
function callingAll(names: readonly string[]): string {
  return file(
    `import { ${names.join(', ')} } from './actions';`,
    '',
    'export async function all(id: string): Promise<void> {',
    ...names.map((name) => `  await ${name}(id);`),
    '}',
  );
}

/** A module that calls `stamp`, which it imports of `from`. */
function callingStamp(from: string): string {
  return file(`import { stamp } from '${from}';`, '', "export const called = stamp('x');");
}

/** `count` operations' modules, each exported whole by `actions/index.ts`, and a module that calls each. */
function flat(count: number): Readonly<Record<string, string>> {
  const names = Array.from({ length: count }, (_, at) => `op${String(at)}`);
  return {
    'actions/index.ts': file(...names.map((name) => `export * from './${name}';`)),
    'helper.ts': callingAll(names),
    ...Object.fromEntries(names.map((name) => [`actions/${name}.ts`, operation(name)])),
  };
}

/**
 * `count` operations' modules in groups of `STARRED.grouped`, each group exported whole by a module
 * of its own, each of those exported whole by `actions/index.ts`, and a module that calls each.
 */
function nested(count: number): Readonly<Record<string, string>> {
  const groups = Array.from({ length: count / STARRED.grouped }, (_, at) => `g${String(at)}`);
  const inGroup = Array.from({ length: STARRED.grouped }, (_, at) => String(at));
  const files: Record<string, string> = {
    'actions/index.ts': file(...groups.map((group) => `export * from './${group}/index';`)),
  };
  const names: string[] = [];
  for (const group of groups) {
    const own = inGroup.map((at) => `${group}op${at}`);
    names.push(...own);
    files[`actions/${group}/index.ts`] = file(...own.map((name) => `export * from './${name}';`));
    for (const name of own) {
      files[`actions/${group}/${name}.ts`] = operation(name);
    }
  }
  return { ...files, 'helper.ts': callingAll(names) };
}

/** How many statements the browser part of the case of some of a module's code holds. */
const BROWSER_STATEMENTS = 3;
const TRACKED: Calls = [[TRACK, 'track']];
const ALL: Calls = [[TRACK, '*']];

describe('which operations a module may call, read of its syntax', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** What `text` may call: a module of `@/actions/…` is of operations, its exports by their names. */
  function callsOf(text: string, exports = false): Calls {
    using parsed = parseModule(api, 'importer.tsx', text);
    return [...calledIn(parsed.sourceFile, { exports, memberOf, operationsOf })];
  }

  it.each([
    { rendered: '<form action={track} />', what: 'given to a form as it is' },
    { rendered: '<form action={track.bind(null, id)} />', what: 'bound in the attribute' },
    {
      rendered: '<form action={track.bind(null, id).bind(null, flag)} />',
      what: 'bound twice in the attribute',
    },
    {
      rendered: '<form action={(track as (form: FormData) => void)!} />',
      what: 'past a cast, parentheses and `!`',
    },
    {
      rendered: '<form action={flag ? track.bind(null, id) : untrack} />',
      what: 'either answer of a condition',
    },
    { rendered: '<form action={flag && track} />', what: 'an operand of `&&`' },
    {
      rendered: '<Editor actions={{ save: track, undo: untrack.bind(null, id) }} />',
      what: 'an object written in the attribute',
    },
    {
      rendered: '<Editor actions={[track, untrack]} />',
      what: 'an array written in the attribute',
    },
    {
      rendered: "<button onClick={() => { void track('x'); }}>go</button>",
      what: 'called in a handler of an element of the platform’s',
    },
  ])('takes an operation $what for handed on', ({ rendered }) => {
    const text = file(NAMED, '', rendering(rendered));

    expect(callsOf(text)).toStrictEqual(NONE);
  });

  it.each([
    { lines: ['export type Track = typeof track | typeof untrack;'], what: 'read in a type alone' },
    { lines: [], what: 'that nothing reads' },
    {
      lines: [
        'export function run(track: () => void): void {',
        '  track();',
        '}',
        'export type Kept = typeof track;',
      ],
      what: 'whose name a parameter declares again',
    },
    {
      lines: ['export { track };', 'export default untrack;'],
      what: 'a module of no directive exports again',
    },
  ])('takes an import $what for no call', ({ lines }) => {
    expect(callsOf(file(NAMED, '', ...lines))).toStrictEqual(NONE);
  });

  it('takes what a module of no directive exports again of an operations module for no call, and what a `use server` module does for one, by the name it has there', () => {
    const again = file(`export { track } from '${TRACK}';`);
    const renamed = file(`export { track as follow } from '${TRACK}';`);
    const held = file(NAMED, '', 'export { track };');

    expect(callsOf(again)).toStrictEqual(NONE);
    expect(callsOf(again, true)).toStrictEqual(TRACKED);
    expect(callsOf(renamed, true)).toStrictEqual(TRACKED);
    expect(callsOf(file(`export * from '${TRACK}';`), true)).toStrictEqual(ALL);
    expect(callsOf(file(`export * as actions from '${TRACK}';`), true)).toStrictEqual(ALL);
    expect(callsOf(held, true)).toStrictEqual(TRACKED);
    expect(callsOf(file(NAMED, '', 'export default track;'), true)).toStrictEqual(TRACKED);
  });

  it('takes a name a `use server` module exports from another module for no read of what it imports by that name', () => {
    const other = file(NAMED, '', "export { track } from '@/helpers';");
    const renamed = file(
      NAMED,
      '',
      "export { track as follow, plain as untrack } from '@/helpers';",
    );
    const own = file(NAMED, '', 'export { track };');

    expect(callsOf(other, true)).toStrictEqual(NONE);
    expect(callsOf(renamed, true)).toStrictEqual(NONE);
    expect(callsOf(own, true)).toStrictEqual(TRACKED);
  });

  it('takes a default export of an operation, past parentheses and casts, for a handing on in a module of no directive and a call in a `use server` module', () => {
    const wrapped = [
      'export default (track);',
      'export default track as (id: string) => Promise<number>;',
      'export default track satisfies (id: string) => Promise<number>;',
    ].map((line) => file(NAMED, '', line));

    for (const text of wrapped) {
      expect(callsOf(text)).toStrictEqual(NONE);
      expect(callsOf(text, true)).toStrictEqual(TRACKED);
    }
  });

  it('takes a default export of a member of a module imported whole for a handing on in a module of no directive, and of any other value of an operation for a call', () => {
    const member = file(WHOLE, '', 'export default actions.track;');
    const others = [
      file(WHOLE, '', 'export default actions.track.bind(null);'),
      file(NAMED, '', 'export default flag ? track : untrack;'),
      file(NAMED, '', 'export default [track];'),
    ];

    expect(callsOf(member)).toStrictEqual(NONE);
    expect(callsOf(member, true)).toStrictEqual(TRACKED);

    for (const text of others) {
      expect(callsOf(text)).toStrictEqual(TRACKED);
    }
  });

  it('takes `export =` of an operation for a call: no read of a default is followed through it', () => {
    expect(callsOf(file(NAMED, '', 'export = track;'))).toStrictEqual(TRACKED);
  });

  it('takes the name an export gives what it exports for no read of an import of that name', () => {
    const aliased = file(
      NAMED,
      "import { plain } from '@/helpers';",
      '',
      'export { plain as track };',
    );
    const both = file(NAMED, '', 'export { untrack as track };');

    expect(callsOf(aliased, true)).toStrictEqual(NONE);
    expect(callsOf(both, true)).toStrictEqual([[TRACK, 'untrack']]);
  });

  it('takes a type a `use server` module exports of what it imports for no call', () => {
    const typed = file(NAMED, '', 'export { type track };');
    const mixed = file(NAMED, '', 'export { type track, untrack };');

    expect(callsOf(typed, true)).toStrictEqual(NONE);
    expect(callsOf(mixed, true)).toStrictEqual([[TRACK, 'untrack']]);
    expect(callsOf(file(NAMED, '', 'export type { track };'), true)).toStrictEqual(NONE);
  });

  it('takes a type a `use server` module exports again of an operations module for no call', () => {
    const typed = file(`export { type Tracked } from '${TRACK}';`);
    const mixed = file(`export { type Tracked, untrack } from '${TRACK}';`);

    expect(callsOf(typed, true)).toStrictEqual(NONE);
    expect(callsOf(mixed, true)).toStrictEqual([[TRACK, 'untrack']]);
    expect(callsOf(file(`export type { Tracked } from '${TRACK}';`), true)).toStrictEqual(NONE);
    expect(callsOf(file(`export type * from '${TRACK}';`), true)).toStrictEqual(NONE);
  });

  it.each([
    { lines: ["export const seen = track('x');"], what: 'called' },
    { lines: ['export const seen = run(track);'], what: 'handed to a call' },
    { lines: ['export const held = track;'], what: 'held in a constant' },
    { lines: ['export const ACTIONS = { track };'], what: 'held in an object' },
    { lines: ['export const ACTIONS = [track];'], what: 'held in an array' },
    { lines: ["export const bound = track.bind(null, 'x');"], what: 'bound outside an attribute' },
    { lines: ['export const name = track.name;'], what: 'read of a member' },
    {
      lines: [rendering('<form action={logged(track)} />')],
      what: 'handed to a call in the attribute',
    },
    {
      lines: [rendering("<form action={async () => { await track('x'); }} />")],
      what: 'called in a function written in the attribute',
    },
    { lines: [rendering('<Shown>{track}</Shown>')], what: 'a child of an element' },
    {
      lines: [rendering('<form {...{ action: track }} />')],
      what: 'spread into an element',
    },
    {
      lines: [rendering('<form action={held} />', '  const held = track.bind(null, id);')],
      what: 'bound into a constant before the attribute',
    },
  ])('takes an operation $what for one the module may call', ({ lines }) => {
    expect(callsOf(file(NAMED, '', ...lines))).toStrictEqual(TRACKED);
  });

  it.each([
    {
      lines: [],
      rendered: "<form action={async () => { 'use server'; await track('x'); }} />",
      what: 'written in the attribute',
    },
    {
      lines: [],
      rendered:
        "<form action={flag ? async function () { 'use server'; await track('x'); } : undefined} />",
      what: 'either answer of a condition in the attribute',
    },
    {
      lines: SUBMIT,
      rendered: '<form action={submit} />',
      what: 'declared beside the element, and given to it',
    },
    {
      lines: SUBMIT,
      rendered: '<Editor actions={{ save: submit.bind(null) }} more={submit} />',
      what: 'declared beside the element, and given twice',
    },
    {
      lines: [
        '  const submit = async (): Promise<void> => {',
        "    'use server';",
        "    await track('x');",
        '  };',
      ],
      rendered: '<form action={submit} />',
      what: 'a constant’s, given to the element',
    },
    { lines: SUBMIT, rendered: '<form />', what: 'that nothing reads' },
  ])(
    'reads no call in a function that opens with `use server` and is only handed on: $what',
    ({ lines, rendered }) => {
      const text = file(NAMED, '', rendering(rendered, ...lines));

      expect(callsOf(text)).toStrictEqual(NONE);
    },
  );

  it.each([
    { lines: SUBMIT, rendered: '<p>{submit()}</p>', what: 'called as the module renders' },
    {
      lines: SUBMIT,
      rendered: '<form action={submit}>{submit()}</form>',
      what: 'given to a form and called',
    },
    {
      lines: [...SUBMIT, '  const actions = { submit };'],
      rendered: '<Editor actions={actions} />',
      what: 'held in an object first',
    },
    {
      lines: SUBMIT,
      rendered: '<form action={logged(submit)} />',
      what: 'handed to a call in the attribute',
    },
    {
      lines: [
        '  let submit = async (): Promise<void> => {',
        "    'use server';",
        "    await track('x');",
        '  };',
      ],
      rendered: '<form action={submit} />',
      what: 'held by a name that may be given another',
    },
    {
      lines: [
        '  async function submit(): Promise<void> {',
        "    await track('x');",
        "    'use server';",
        '  }',
      ],
      rendered: '<form action={submit} />',
      what: 'whose directive is not what it opens with',
    },
    {
      lines: [],
      rendered: "<form action={logged(async () => { 'use server'; await track('x'); })} />",
      what: 'written in a call in the attribute',
    },
  ])('reads the calls in a function that opens with `use server` $what', ({ lines, rendered }) => {
    const text = file(NAMED, '', rendering(rendered, ...lines));

    expect(callsOf(text)).toStrictEqual(TRACKED);
  });

  it('reads the calls in a function that opens with `use server` and is exported, by a modifier, a name or as the default', () => {
    const body = ["  'use server';", "  await track('x');", '}'];
    const modified = file(NAMED, '', 'export async function submit(): Promise<void> {', ...body);
    const named = file(
      NAMED,
      '',
      'async function submit(): Promise<void> {',
      ...body,
      '',
      'export { submit };',
    );
    const defaulted = file(
      NAMED,
      '',
      'async function submit(): Promise<void> {',
      ...body,
      '',
      'export default submit;',
    );
    const constant = file(NAMED, '', 'export const submit = async (): Promise<void> => {', ...body);

    for (const text of [modified, named, defaulted, constant]) {
      expect(callsOf(text)).toStrictEqual(TRACKED);
    }
  });

  it('takes an operation React’s `useActionState` is handed as its action for handed on, and one any other call is handed for a call', () => {
    const react = "import { useActionState } from 'react';";

    expect(callsOf(handing(react, 'useActionState', 'track', '0'))).toStrictEqual(NONE);
    expect(callsOf(handing(react, 'useActionState', 'track.bind(null, id)', '0'))).toStrictEqual(
      NONE,
    );
    expect(
      callsOf(handing("import * as React from 'react';", 'React.useActionState', 'track', '0')),
    ).toStrictEqual(NONE);
    expect(
      callsOf(handing("import { useActionState } from '@/hooks';", 'useActionState', 'track', '0')),
    ).toStrictEqual(TRACKED);
    expect(callsOf(handing(react, 'useActionState', 'run', 'track'))).toStrictEqual(TRACKED);
    expect(callsOf(handing(react, 'useActionState', 'logged(track)', '0'))).toStrictEqual(TRACKED);
    expect(callsOf(handing(react, 'useMemo', 'track', '[]'))).toStrictEqual(TRACKED);
  });

  it('reads no `require` in a function that is only handed on, nor in one a browser part holds', () => {
    const required =
      "(require('@/actions/track') as { track: (id: string) => Promise<number> }).track('x')";
    const handed = file(
      'export default function L() {',
      `  return <form action={async () => { 'use server'; await ${required}; }} />;`,
      '}',
    );
    const called = file(
      'export default function L() {',
      `  return <form action={async () => { await ${required}; }} />;`,
      '}',
    );
    const held = file(
      'export default function Panel() {',
      `  const like = () => { void ${required}; };`,
      '  return <Like onPress={like} />;',
      '}',
    );
    using parsed = parseModule(api, 'importer.tsx', held);
    const panel = parsed.sourceFile.statements.find((each) => isFunctionDeclaration(each));
    const rendered = panel?.body?.statements ?? [];
    const importing = { exports: false, memberOf, operationsOf };

    expect(callsOf(handed)).toStrictEqual(NONE);
    expect(callsOf(called)).toStrictEqual(ALL);
    expect([...calledIn(parsed.sourceFile, importing, { nodes: [], rendered })]).toStrictEqual(
      NONE,
    );
    expect([...calledIn(parsed.sourceFile, importing, { nodes: rendered })]).toStrictEqual(ALL);
  });

  it('reads some of a module’s code alone: what it is given whole, and what it is given to read outside the functions that holds', () => {
    const text = file(
      NAMED,
      "import { stamp } from '@/actions/clock';",
      "import { plain } from '@/actions/plain';",
      "import { save } from '@/actions/save';",
      '',
      'export default function Panel({ id }: { id: string }) {',
      '  const first = run(() => track(id));',
      '  const like = () => { void save(id); };',
      '  const shown = [id].map(() => stamp());',
      '  return <Like onPress={like} more={() => { void plain(id); }} />;',
      '}',
    );
    using parsed = parseModule(api, 'importer.tsx', text);
    const panel = parsed.sourceFile.statements.find((each) => isFunctionDeclaration(each));
    const [server, ...browser] = panel?.body?.statements ?? [];
    const importing = { exports: false, memberOf, operationsOf };
    const read = (within?: Within): Calls => [...calledIn(parsed.sourceFile, importing, within)];
    const tracked = [TRACK, 'track'];
    const stamped = ['@/actions/clock', 'stamp'];
    const all = [tracked, ['@/actions/save', 'save'], stamped, ['@/actions/plain', 'plain']];

    expect(server).toBeDefined();
    expect(browser).toHaveLength(BROWSER_STATEMENTS);
    expect(read()).toStrictEqual(all);
    expect(read({ nodes: [...(server === undefined ? [] : [server]), ...browser] })).toStrictEqual(
      all,
    );
    expect(read({ nodes: server === undefined ? [] : [server], rendered: browser })).toStrictEqual([
      tracked,
      stamped,
    ]);
    expect(read({ nodes: [], rendered: panel?.body?.statements ?? [] })).toStrictEqual([stamped]);
  });

  it('reads a member of the module imported whole as the operation, and the module held otherwise as a call of it whole', () => {
    const bound = file(WHOLE, '', rendering('<form action={actions.track.bind(null, id)} />'));
    const called = file(WHOLE, '', "export const seen = actions.track('x');");
    const held = file(WHOLE, '', 'export const names = Object.keys(actions);');
    const required = file(
      `import actions = require('${TRACK}');`,
      '',
      "export const seen = actions.track('x');",
    );

    expect(callsOf(bound)).toStrictEqual(NONE);
    expect(callsOf(called)).toStrictEqual(TRACKED);
    expect(callsOf(held)).toStrictEqual(ALL);
    expect(callsOf(required)).toStrictEqual(TRACKED);
  });

  it('takes a module loaded by `import()` or `require` for called whole, and one of no operations for none', () => {
    const loaded = file(
      'export async function seen(): Promise<number> {',
      `  const { track } = await import('${TRACK}');`,
      "  return track('x');",
      '}',
    );
    const required = file(`export const actions = require('${TRACK}');`);
    const plain = file("import { track } from '@/helpers';", '', "export const seen = track('x');");

    expect(callsOf(loaded)).toStrictEqual(ALL);
    expect(callsOf(required)).toStrictEqual(ALL);
    expect(callsOf(plain)).toStrictEqual(NONE);
  });

  it('names the first export a module may call of each operations module, each module once', () => {
    const text = file(
      NAMED,
      "import { stamp } from '@/actions/clock';",
      '',
      "export const first = untrack('x');",
      "export const second = track('x');",
      'export const third = stamp();',
    );

    expect(callsOf(text)).toStrictEqual([
      [TRACK, 'untrack'],
      ['@/actions/clock', 'stamp'],
    ]);
  });

  describe('of operations a module exports whole', () => {
    let dir: string;

    beforeAll(() => {
      const made = mkdtempSync(path.join(os.tmpdir(), 'rs-operation-uses-'));
      dir = realpathSync(made);
    });

    afterAll(() => {
      rmSync(dir, { force: true, recursive: true });
    });

    /**
     * What `helper.ts` of `files` — or `helper.tsx`, where they hold one — may call, and how many
     * times reading it asked which module a specifier names.
     */
    function read(
      name: string,
      files: Readonly<Record<string, string>>,
    ): { readonly asked: number; readonly called: ReadonlyMap<string, string> } {
      const root = path.join(dir, name);
      for (const [relative, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
        writeFileSync(path.join(root, relative), text);
      }
      using modules = new Modules(api, root);
      const asked = vi.spyOn(modules, 'targetOf');
      const calls = closedOperations({
        kindOf: (each) => modules.kindOf(each),
        // No module of these cases exports by CommonJS.
        loadedBy: () => [],
        parse: (each) => modules.parse(each, false).sourceFile,
        targetOf: (specifier, from) => modules.targetOf(specifier, from).file,
      });
      const helper = path.join(root, 'helper.tsx' in files ? 'helper.tsx' : 'helper.ts');
      const called = calls(helper, modules.parse(helper, false).sourceFile);
      return { asked: asked.mock.calls.length, called };
    }

    /** What `helper.ts` of `files` may call, by the files' paths in them. */
    function calledOf(name: string, files: Readonly<Record<string, string>>): Calls {
      const root = path.join(dir, name);
      const calls: (readonly [string, string])[] = [];
      for (const [called, exported] of read(name, files).called) {
        calls.push([path.relative(root, called), exported]);
      }
      return calls;
    }

    it('reads through modules that export each other whole, and stops at an export of a module’s own', () => {
      const circular = {
        'actions/again.ts': file("export * from './index';"),
        'actions/index.ts': file("export * from './again';", "export * from './stamp';"),
        'actions/stamp.ts': operation('stamp'),
        'helper.ts': callingStamp('./actions/again'),
      };
      const own = {
        'actions/group.ts': file(
          "export * from './stamp';",
          '',
          'export function stamp(id: string): string {',
          '  return id;',
          '}',
        ),
        'actions/index.ts': file("export * from './group';"),
        'actions/stamp.ts': operation('stamp'),
        'helper.ts': callingStamp('./actions'),
      };
      const wrapped = {
        'actions/index.ts': file("export * from './outer';"),
        'actions/outer.ts': file("'use server';", '', "export * from './stamp';"),
        'actions/stamp.ts': operation('stamp'),
        'helper.ts': callingStamp('./actions'),
      };

      expect(calledOf('circular', circular)).toStrictEqual([['actions/stamp.ts', 'stamp']]);
      expect(calledOf('own', own)).toStrictEqual(NONE);
      expect(calledOf('wrapped', wrapped)).toStrictEqual([['actions/outer.ts', 'stamp']]);
    });

    it('reads a member of a module another exports whole under a name as the operation: handed to a form, no call', () => {
      const actions = {
        'actions/index.ts': file("export * as actions from './stamp';"),
        'actions/stamp.ts': operation('stamp'),
      };
      const imported = "import { actions } from './actions';";
      const handed = file(
        imported,
        '',
        'export function Form() {',
        "  return <form action={actions.stamp.bind(null, 'x')} />;",
        '}',
      );
      const called = file(imported, '', "export const called = actions.stamp('x');");
      const held = file(imported, '', 'export const names = Object.keys(actions);');

      expect(calledOf('a member handed on', { ...actions, 'helper.tsx': handed })).toStrictEqual(
        NONE,
      );
      expect(calledOf('a member called', { ...actions, 'helper.ts': called })).toStrictEqual([
        ['actions/stamp.ts', 'stamp'],
      ]);
      expect(calledOf('the module held', { ...actions, 'helper.ts': held })).toStrictEqual([
        ['actions/stamp.ts', '*'],
      ]);
    });

    it('reads a member of a name a module exports a module of no directive whole under as that module’s export of the name', () => {
      const actions = {
        'actions/index.ts': file(
          "export { plain } from './plain';",
          "export { stamp } from './stamp';",
        ),
        'actions/plain.ts': operation('plain'),
        'actions/stamp.ts': operation('stamp'),
        'public.ts': file("export * as actions from './actions';"),
        'whole.ts': file("export * from './public';"),
      };
      const called = file(
        "import { actions } from './public';",
        '',
        "export const called = actions.plain('x');",
      );
      const handed = file(
        "import { actions } from './whole';",
        '',
        'export function Form() {',
        "  return <form action={actions.plain.bind(null, 'x')} />;",
        '}',
      );

      expect(calledOf('a member called', { ...actions, 'helper.ts': called })).toStrictEqual([
        ['actions/plain.ts', 'plain'],
      ]);
      expect(calledOf('a member handed on', { ...actions, 'helper.tsx': handed })).toStrictEqual(
        NONE,
      );
    });

    it('reads a default a module of no directive exports of an operation, past parentheses, as the operation', () => {
      const actions = {
        'actions/index.ts': file("import { stamp } from './stamp';", '', 'export default (stamp);'),
        'actions/stamp.ts': operation('stamp'),
      };
      const called = file(
        "import stamp from './actions';",
        '',
        "export const called = stamp('x');",
      );
      const handed = file(
        "import stamp from './actions';",
        '',
        'export function Form() {',
        '  return <form action={stamp} />;',
        '}',
      );

      expect(calledOf('a default called', { ...actions, 'helper.ts': called })).toStrictEqual([
        ['actions/stamp.ts', 'stamp'],
      ]);
      expect(calledOf('a default handed on', { ...actions, 'helper.tsx': handed })).toStrictEqual(
        NONE,
      );
    });

    it.each([
      {
        exporting: file("import * as actions from './stamp';", '', 'export default actions.stamp;'),
        what: 'a member of a module imported whole',
      },
      {
        exporting: file(
          "import { stamp } from './stamp';",
          '',
          'export default <(id: string) => Promise<string>>stamp;',
        ),
        what: 'an import past a cast in angle brackets',
      },
    ])(
      'reads a default a module of no directive exports of $what as the operation',
      ({ exporting, what }) => {
        const actions = { 'actions/index.ts': exporting, 'actions/stamp.ts': operation('stamp') };
        const called = file(
          "import stamp from './actions';",
          '',
          "export const called = stamp('x');",
        );
        const handed = file(
          "import stamp from './actions';",
          '',
          'export function Form() {',
          '  return <form action={stamp} />;',
          '}',
        );

        expect(calledOf(`${what}, called`, { ...actions, 'helper.ts': called })).toStrictEqual([
          ['actions/stamp.ts', 'stamp'],
        ]);
        expect(calledOf(`${what}, handed on`, { ...actions, 'helper.tsx': handed })).toStrictEqual(
          NONE,
        );
      },
    );

    it('takes a default a module exports of a member of a name another module exports a module whole under for a call: no read of the default is followed to it', () => {
      const files = {
        'actions/stamp.ts': operation('stamp'),
        'helper.ts': file(
          "import { actions } from './public';",
          '',
          'export default actions.stamp;',
        ),
        'public.ts': file("export * as actions from './actions/stamp';"),
      };

      expect(calledOf('a default of a member of a name', files)).toStrictEqual([
        ['actions/stamp.ts', 'stamp'],
      ]);
    });

    it('takes no default of a module exported whole: `export *` exports none', () => {
      const files = {
        'actions/index.ts': file("export * from './stamp';"),
        'actions/stamp.ts': file(
          "'use server';",
          '',
          'export default async function stamp(id: string): Promise<string> {',
          '  return id;',
          '}',
        ),
        'helper.ts': file(
          "import stamp from './actions';",
          '',
          "export const called = stamp('x');",
        ),
      };
      const own = {
        ...files,
        'helper.ts': file(
          "import stamp from './actions/stamp';",
          '',
          "export const called = stamp('x');",
        ),
      };

      expect(calledOf('default through a star', files)).toStrictEqual(NONE);
      expect(calledOf('default of its own module', own)).toStrictEqual([
        ['actions/stamp.ts', 'default'],
      ]);
    });

    it.each([
      { files: flat, what: 'each an operations module' },
      { files: nested, what: 'each a module that exports operations modules whole' },
    ])(
      'reads the modules a module exports whole once, $what: four times the operations ask four times as much, not sixteen',
      ({ files, what }) => {
        const few = read(`few ${what}`, files(STARRED.few));
        const many = read(`many ${what}`, files(STARRED.many));

        expect(few.called.size).toBe(STARRED.few);
        expect(many.called.size).toBe(STARRED.many);
        expect(many.asked).toBeLessThanOrEqual(
          few.asked * (STARRED.many / STARRED.few) * STARRED.slack,
        );
      },
    );
  });

  describe('of what is found past a call', () => {
    /** The modules of the case: a helper that calls three operations, and what those import. */
    const REACHED: Readonly<Record<string, readonly CallEdge[]>> = {
      'a.ts': [edge('shared'), edge('lib')],
      'b.ts': [edge('shared')],
      'c.ts': [edge('shared'), edge('made')],
      'helper.ts': [edge('a', 'a'), edge('b', 'b'), edge('c', 'c')],
    };
    /** What `b.ts` imports of Drizzle's builders. */
    const BUILDER: LibraryRead = { names: ['eq'], specifier: 'drizzle-orm' };
    const OWN: Readonly<Record<string, Facts>> = { 'b.ts': { builder: BUILDER } };

    /**
     * What a party that reaches `helper.ts` is found to call first, and what was asked as it was
     * read: `runs` is the module that runs, as it loads, what counts beside a builder.
     */
    function found(
      reading: { builder?: boolean; read: (facts: Facts) => Facts },
      runs = 'made.ts',
    ) {
      const asked: (readonly [readonly string[], boolean])[] = [];
      const past = new PastCalls(
        {
          atLoad: (files, builder) => {
            asked.push([files, builder]);
            return builder && files.includes(runs) ? `${runs} runs` : undefined;
          },
          follows: () => true,
          own: (each) => OWN[each] ?? {},
          reached: (each) => REACHED[each] ?? [],
        },
        (each) => each,
      );
      const base = new Set(['helper.ts']);
      return { asked, called: past.first(base, base, reading, new Map()) };
    }

    it('asks what the modules past a call run as they load once of each, and a builder found past one call counts for the calls after', () => {
      const { asked, called } = found({ builder: false, read: asEvaluated });

      expect(called).toStrictEqual({
        facts: { atLoad: 'made.ts runs' },
        module: 'c.ts',
        operation: 'c',
      });
      expect(asked).toStrictEqual([
        [['a.ts', 'shared.ts', 'lib.ts'], false],
        [['b.ts'], true],
        // A builder is reached past the second call: what was read before it is asked beside it.
        [['helper.ts'], true],
        [['a.ts', 'shared.ts', 'lib.ts'], true],
        [['c.ts', 'made.ts'], true],
      ]);
    });

    it('asks what was read before a builder was reached again beside it: of an earlier call it is that call’s, of the party’s own reach the call’s that reached the builder', () => {
      const earlier = found({ builder: false, read: asEvaluated }, 'lib.ts');
      const own = found({ builder: false, read: asEvaluated }, 'helper.ts');

      expect(earlier.called).toStrictEqual({
        facts: { atLoad: 'lib.ts runs' },
        module: 'a.ts',
        operation: 'a',
      });
      expect(own.called).toStrictEqual({
        facts: { atLoad: 'helper.ts runs' },
        module: 'b.ts',
        operation: 'b',
      });
    });

    it('asks it of the first call where the party reaches a builder itself, and of none where a builder is a library', () => {
      const beside = found({ builder: true, read: asEvaluated });
      const rendered = found({ read: asRendered });

      expect(beside.asked[0]).toStrictEqual([['a.ts', 'shared.ts', 'lib.ts'], true]);
      expect(rendered.asked).toStrictEqual([]);
      expect(rendered.called).toStrictEqual({
        facts: { library: BUILDER },
        module: 'b.ts',
        operation: 'b',
      });
    });
  });
});
