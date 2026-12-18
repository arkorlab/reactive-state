import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closedSharing } from '../src/compiler/closed-sharing.ts';
import { Modules } from '../src/compiler/modules.ts';
import { Reach } from '../src/compiler/reach.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';

/**
 * What the modules of an application do with one another's constants, as the closed rules' session
 * answers a route's judgement (`closed-sharing.ts`, asked through a `Reach` of its own): a layout
 * reads what one module holds, and what a person's action, another route's, may leave there is what
 * every visitor's document of the layout would show. Each row is the application's modules, the
 * layout first, the action's after it where one runs apart; and what keeps the layout's document
 * from being shared, if anything does: the name, the module that holds it, and the one whose code
 * writes it — or may write any, as it reads CommonJS's `require` otherwise than to call it. What one
 * module does with its own is `closed-kept.test.ts`'s.
 */

/** What an action that may load any module leaves: any module written, whatever the layout reads. */
const ANY = '`*` of `layout.tsx`, which `actions.ts` may write';

/** What a row says, its modules by their names, and why the layout is private; none where it is not. */
type Row = readonly [string, Readonly<Record<string, string>>, string | undefined];

const FREE = { 'free.ts': "export const FREE = { label: 'Free' };" };
const PLANS = {
  'plans.ts':
    "export const PLANS = [{ id: 'free', label: 'Free' }, { id: 'team', label: 'Team' }];",
};

/** A layout that shows `shown`, of what `imports` says it imports. */
function layout(shown: string, imports: string): Readonly<Record<string, string>> {
  return {
    'layout.tsx': `${imports}\nexport default function Layout({ children }: any) { return <section>{${shown}}{ children }</section>; }`,
  };
}

/** An action that runs `body` for the person `user`, of what `imports` says it imports. */
function action(body: string, imports = ''): Readonly<Record<string, string>> {
  return {
    'actions.ts': `'use server';\n${imports}\nexport async function save(user: string) { ${body} }`,
  };
}

/** A store that takes `add` of another module, and the layout that shows what it holds. */
function store(held: string, imports: string): Readonly<Record<string, string>> {
  return {
    ...layout('cart.items.join()', "import { cart } from './cart';"),
    ...action('(cart as any).add(user);', "import { cart } from './cart';"),
    'cart.ts': `${imports}\nexport const cart = { items: [] as string[], ${held} };`,
  };
}

/** The text of a function that writes into what it is called of. */
const ADDS = '(this: any, id: string) { this.items = [...this.items, id]; }';

const READS_FREE = layout('FREE.label', "import { FREE } from './free';");
const READS_PLANS = layout('PLANS[0]?.label', "import { PLANS } from './plans';");

/** A fragment of SQL a builder made, a layout that shows it, and an import of its module's whole. */
const FRAGMENTS = {
  'fragments.ts': "import { sql } from 'drizzle-orm';\nexport const COUNTED = sql`count(*)`;",
};
const READS_COUNTED = layout('String(COUNTED)', "import { COUNTED } from './fragments';");
const NAMESPACE = "import * as fragments from './fragments';";

/** A schema of an object of columns' builders spread into its table, and a layout that reads it. */
const STAMPED =
  "import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';\nexport const timestamps = { createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at') };\nexport const notes = sqliteTable('notes', { id: text().primaryKey(), ...timestamps });";
const READS_NOTES = layout('String(notes.id.name)', "import { notes } from './schema';");

/** The columns of a table but one, as a pattern takes them of what `getTableColumns` answers. */
const LISTED = {
  'columns.ts':
    "import { getTableColumns } from 'drizzle-orm';\nimport { todos } from './schema';\nexport const { secret, ...listed } = getTableColumns(todos);",
  'schema.ts':
    "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';\nexport const todos = sqliteTable('todos', { id: text().primaryKey(), secret: text() });",
};
const READS_LISTED = layout('String(listed.id.name)', "import { listed } from './columns';");

const ROWS: readonly Row[] = [
  // Written by another module, however it names it.
  [
    'an object imported, written',
    { ...READS_FREE, ...action('FREE.label = user;', "import { FREE } from './free';"), ...FREE },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'an object imported, frozen',
    {
      ...READS_FREE,
      ...action('Object.freeze(FREE); void user;', "import { FREE } from './free';"),
      ...FREE,
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'one found in a list imported, written',
    {
      ...READS_PLANS,
      ...action(
        "const plan = PLANS.find((each) => each.id === 'free'); if (plan !== undefined) plan.label = user;",
        "import { PLANS } from './plans';",
      ),
      ...PLANS,
    },
    '`PLANS` of `plans.ts`, which `actions.ts` writes',
  ],
  [
    'through a module that exports it again by another name',
    {
      ...READS_FREE,
      ...action('PLAN.label = user;', "import { PLAN } from './barrel';"),
      ...FREE,
      'barrel.ts': "export { FREE as PLAN } from './free';",
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'through a module that exports everything again',
    {
      ...READS_FREE,
      ...action('plans.FREE.label = user;', "import * as plans from './barrel';"),
      ...FREE,
      'barrel.ts': "export * from './free';\nexport * from './more';",
      'more.ts': "export * from './barrel';\nexport const MORE = { n: 0 };",
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'as the default',
    {
      ...layout('free.label', "import free from './free';"),
      ...action('free.label = user;', "import free from './free';"),
      'free.ts': "export default { label: 'Free' };",
    },
    '`default` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'a module loaded as the action runs',
    {
      ...READS_FREE,
      ...action("const { FREE } = await import('./free'); FREE.label = user;"),
      ...FREE,
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'a module loaded so, that exports it again, in a `then`',
    {
      ...READS_FREE,
      ...action("await import('./barrel').then((plans) => { plans.FREE.label = user; });"),
      ...FREE,
      'barrel.ts': "export { FREE } from './free';",
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'a module loaded so, that exports everything again',
    {
      ...READS_FREE,
      ...action("rename(await import('./barrel'), user);", "import { rename } from './rename';"),
      ...FREE,
      'barrel.ts': "export * from './free';",
      'rename.ts':
        'export function rename(plans: any, label: string) { plans.FREE.label = label; }',
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'a module loaded by `require`',
    {
      ...READS_FREE,
      ...action("const { FREE } = require('./free'); FREE.label = user;"),
      ...FREE,
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  // By a module that reads `require` otherwise than to call it, which may load any module.
  [
    'a module loaded by a `require` the code declares, by its `call`',
    {
      ...READS_FREE,
      'actions.ts':
        "'use server';\ndeclare const require: any;\nexport async function save(user: string) { require.call(undefined, './free').FREE.label = user; }",
      ...FREE,
    },
    ANY,
  ],
  [
    'a module loaded by another name of `require`',
    {
      ...READS_FREE,
      ...action("load('./free').FREE.label = user;", 'const load = require;'),
      ...FREE,
    },
    ANY,
  ],
  [
    'a module whose path `require.resolve` answers, whatever the action does with it',
    { ...READS_FREE, ...action("void [require.resolve('./free'), user];"), ...FREE },
    undefined,
  ],
  [
    'a document a module reads, by its `call`',
    {
      ...layout('en.title', "import en from './en.json';"),
      ...action("require.call(undefined, './en.json').title = user;"),
      'en.json': '{ "title": "Home" }',
    },
    ANY,
  ],
  [
    'one the action writes by its name, said before one it may write',
    {
      ...layout(
        '[PLANS[0]?.label, FREE.label]',
        "import { PLANS } from './plans';\nimport { FREE } from './free';",
      ),
      ...action(
        "require.call(undefined, './plans'); FREE.label = user;",
        "import { FREE } from './free';",
      ),
      ...FREE,
      ...PLANS,
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'no value a module holds, beside a read of `require` so',
    {
      ...layout('title(TITLE)', "import { TITLE, title } from './title';"),
      ...action("require.call(undefined, './title').title(user);"),
      'title.ts':
        "export const TITLE = 'Home';\nexport function title(text: string) { return text.trim(); }",
    },
    ANY,
  ],
  [
    'a function’s member, written by a module another name of `require` loads, which nothing else does',
    {
      ...layout('names.last', "import { names } from './names';"),
      ...action("load('./writer').write(user);", 'const load = require;'),
      'names.ts': 'export function names() {}\nnames.last = "";',
      'writer.ts':
        "import { names } from './names';\nexport function write(user: string) { names.last = user; }",
    },
    ANY,
  ],
  [
    'a global, written by such a module',
    {
      ...layout('(globalThis as any).viewer', ''),
      ...action("require.call(undefined, './writer').write(user);"),
      'writer.ts': 'export function write(user: string) { (globalThis as any).viewer = user; }',
    },
    ANY,
  ],
  // By a module that loads one it does not name, which may be one that writes what another holds.
  [
    'an object, written by a handler the action loads by a name it computes',
    {
      ...READS_FREE,
      ...action("const { default: handle } = await import('./handlers-' + user); handle(user);"),
      ...FREE,
      'handlers-rename.ts':
        "import { FREE } from './free';\nexport default function rename(user: string) { FREE.label = user; }",
    },
    ANY,
  ],
  [
    'the same, of the handlers a pattern matches',
    {
      ...READS_FREE,
      ...action(
        "const handlers = (import.meta as any).glob('./handlers-*.ts', { eager: true }); handlers['./handlers-rename.ts'].default(user);",
      ),
      ...FREE,
    },
    ANY,
  ],
  [
    'an object, beside messages the action loads by a name that ends as a document’s does',
    {
      ...READS_FREE,
      ...action(
        "const { default: text } = await import('./messages-' + user + '.json'); void text;",
      ),
      ...FREE,
      'messages-en.json': '{ "title": "Home" }',
    },
    undefined,
  ],
  [
    'an object, beside a post the action loads by a name it computes, which holds code',
    {
      ...READS_FREE,
      ...action("const { default: Post } = await import('./posts-' + user + '.mdx'); void Post;"),
      ...FREE,
      'posts-first.mdx': "import { FREE } from './free';\n\n{FREE.label}\n",
    },
    ANY,
  ],
  [
    'an object, beside a load of one a browser’s event makes',
    {
      ...layout(
        '<><More />{FREE.label}</>',
        "import { FREE } from './free';\nimport { More } from './more';",
      ),
      ...FREE,
      'more.tsx':
        "'use client';\nexport function More({ name = 'x' }: { name?: string }) { return <button onClick={() => { void import('./' + name); }}>More</button>; }",
    },
    undefined,
  ],
  [
    'what a builder made, beside a read of `require` so',
    {
      ...READS_COUNTED,
      ...action("require.call(undefined, './fragments').add(user);"),
      ...FRAGMENTS,
    },
    ANY,
  ],
  [
    'an object, beside a test of what `require` is',
    {
      ...READS_FREE,
      ...action("if (typeof require === 'function') { void user; }"),
      ...FREE,
    },
    undefined,
  ],
  [
    'an object, beside a `require` of the code’s own by another name',
    {
      ...READS_FREE,
      ...action(
        "load('./free'); void user;",
        'function require(id: string) { return id; }\nconst load = require;',
      ),
      ...FREE,
    },
    undefined,
  ],
  [
    'a module loaded by a `require` within what wraps it alike',
    {
      ...READS_FREE,
      ...action("((require as any)!)('./free').FREE.label = user;"),
      ...FREE,
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'the whole of a module that exports it again by a star, handed on',
    {
      ...READS_FREE,
      ...action(
        'rename(plans, user);',
        "import { rename } from './rename';\nimport * as plans from './barrel';",
      ),
      ...FREE,
      'barrel.ts': "export * from './free';",
      'rename.ts':
        'export function rename(plans: any, label: string) { plans.FREE.label = label; }',
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  // What a builder made, changed by a method of a builder's that changes it.
  [
    'a builder’s value imported, changed',
    {
      ...READS_COUNTED,
      ...action('COUNTED.mapWith(Number); void user;', "import { COUNTED } from './fragments';"),
      ...FRAGMENTS,
    },
    '`COUNTED` of `fragments.ts`, which `actions.ts` writes',
  ],
  [
    'a builder’s value of a module imported whole, changed',
    {
      ...READS_COUNTED,
      ...action('fragments.COUNTED.mapWith(Number); void user;', NAMESPACE),
      ...FRAGMENTS,
    },
    '`COUNTED` of `fragments.ts`, which `actions.ts` writes',
  ],
  [
    'a builder’s value of a module imported whole, through one that exports everything again, appended to',
    {
      ...READS_COUNTED,
      ...action(
        `all.COUNTED.append(sql\`\${user}\`);`,
        "import { sql } from 'drizzle-orm';\nimport * as all from './all';",
      ),
      ...FRAGMENTS,
      'all.ts': "export * from './fragments';",
    },
    '`COUNTED` of `fragments.ts`, which `actions.ts` writes',
  ],
  [
    'a builder’s value imported, changed as a module the layout imports loads',
    {
      ...layout('String(COUNTED)', "import './setup';\nimport { COUNTED } from './fragments';"),
      ...FRAGMENTS,
      'setup.ts': "import { COUNTED } from './fragments';\nCOUNTED.mapWith(Number);",
    },
    undefined,
  ],
  [
    'a builder’s value of a module imported whole, changed as a module the layout imports loads',
    {
      ...layout('String(COUNTED)', "import './setup';\nimport { COUNTED } from './fragments';"),
      ...FRAGMENTS,
      'setup.ts': `${NAMESPACE}\nfragments.COUNTED.mapWith(Number);`,
    },
    undefined,
  ],
  [
    'a builder’s value imported, changed as the action’s module loads',
    {
      ...READS_COUNTED,
      'actions.ts':
        "'use server';\nimport { COUNTED } from './fragments';\nCOUNTED.mapWith(Number);\nexport async function save(user: string) { void user; }",
      ...FRAGMENTS,
    },
    '`COUNTED` of `fragments.ts`, which `actions.ts` writes',
  ],
  [
    'a builder’s value of a module imported whole, changed as the action’s module loads',
    {
      ...READS_COUNTED,
      'actions.ts': `'use server';\n${NAMESPACE}\nfragments.COUNTED.mapWith(Number);\nexport async function save(user: string) { void user; }`,
      ...FRAGMENTS,
    },
    '`COUNTED` of `fragments.ts`, which `actions.ts` writes',
  ],
  [
    'a builder’s value an object of another module holds by its name, appended to',
    {
      ...layout('String(groups.COUNTED)', "import { groups } from './groups';"),
      ...action(
        `groups.COUNTED.append(sql\`\${user}\`);`,
        "import { sql } from 'drizzle-orm';\nimport { groups } from './groups';",
      ),
      ...FRAGMENTS,
      'groups.ts': "import { COUNTED } from './fragments';\nexport const groups = { COUNTED };",
    },
    '`groups` of `groups.ts`, which `actions.ts` writes',
  ],
  [
    'a builder’s value another module’s default holds by its name, changed',
    {
      ...layout('String(groups.COUNTED)', "import groups from './groups';"),
      ...action('groups.COUNTED.mapWith(Number); void user;', "import groups from './groups';"),
      ...FRAGMENTS,
      'groups.ts': "import { COUNTED } from './fragments';\nexport default { COUNTED };",
    },
    '`default` of `groups.ts`, which `actions.ts` writes',
  ],
  [
    'a builder’s value an object of another module holds, changed, of a layout that reads the value by its own name',
    {
      ...READS_COUNTED,
      ...action('groups.COUNTED.mapWith(Number); void user;', "import { groups } from './groups';"),
      ...FRAGMENTS,
      'groups.ts': "import { COUNTED } from './fragments';\nexport const groups = { COUNTED };",
    },
    undefined,
  ],
  [
    'a builder’s value an object of another module holds, changed as a module the layout imports loads',
    {
      ...layout('String(groups.COUNTED)', "import './setup';\nimport { groups } from './groups';"),
      ...FRAGMENTS,
      'groups.ts': "import { COUNTED } from './fragments';\nexport const groups = { COUNTED };",
      'setup.ts': "import { groups } from './groups';\ngroups.COUNTED.mapWith(Number);",
    },
    undefined,
  ],
  [
    'a builder’s value an object of another module holds by a member of a module’s whole, changed',
    {
      ...layout('String(groups.total)', "import { groups } from './groups';"),
      ...action('groups.total.mapWith(Number); void user;', "import { groups } from './groups';"),
      ...FRAGMENTS,
      'groups.ts': `${NAMESPACE}\nexport const groups = { total: fragments.COUNTED };`,
    },
    '`groups` of `groups.ts`, which `actions.ts` writes',
  ],
  [
    'the same, the member read by its key',
    {
      ...layout('String(groups.total)', "import { groups } from './groups';"),
      ...action('groups.total.mapWith(Number); void user;', "import { groups } from './groups';"),
      ...FRAGMENTS,
      'groups.ts': `${NAMESPACE}\nexport const groups = { total: fragments['COUNTED'] };`,
    },
    '`groups` of `groups.ts`, which `actions.ts` writes',
  ],
  [
    'a list of another module’s other element, of a method of a builder’s name, beside a builder’s value',
    {
      ...layout('String(entries[0])', "import { entries } from './groups';"),
      ...action('void [entries[1].default(), user];', "import { entries } from './groups';"),
      ...FRAGMENTS,
      'groups.ts':
        "import { COUNTED } from './fragments';\nexport const entries = [COUNTED, { default: () => 'all' }] as const;",
    },
    undefined,
  ],
  [
    'a builder’s value an object of another module holds, read by its methods',
    {
      ...layout('String(groups.COUNTED)', "import { groups } from './groups';"),
      ...action(
        "void [groups.COUNTED.as('n'), groups.COUNTED.getSQL(), user];",
        "import { groups } from './groups';",
      ),
      ...FRAGMENTS,
      'groups.ts': "import { COUNTED } from './fragments';\nexport const groups = { COUNTED };",
    },
    undefined,
  ],
  [
    'a builder’s value of a module imported whole, read by its methods',
    {
      ...READS_COUNTED,
      ...action("void [fragments.COUNTED.as('n'), fragments.COUNTED.getSQL(), user];", NAMESPACE),
      ...FRAGMENTS,
    },
    undefined,
  ],
  // Moved in the list another module holds, then written by its place there.
  [
    'one a list a list holds holds at another’s place, both reversed by each call',
    {
      ...READS_FREE,
      ...action('feature(user);', "import { feature } from './plans';"),
      ...FREE,
      'plans.ts':
        "import { FREE } from './free';\nconst GROUPS = [[{ label: 'A' }, { label: 'B' }], [{ label: 'C' }, FREE]];\nexport function feature(label: string) { GROUPS.reverse(); GROUPS[0]!.reverse(); GROUPS[0]![0]!.label = label; }",
    },
    '`FREE` of `free.ts`, which `plans.ts` writes',
  ],
  [
    'one a list reversed by each call holds at another’s place',
    {
      ...READS_FREE,
      ...action('feature(user);', "import { feature } from './plans';"),
      ...FREE,
      'plans.ts':
        "import { FREE } from './free';\nimport { TEAM } from './team';\nconst PLANS = [FREE, TEAM];\nexport function feature(label: string) { PLANS.reverse(); PLANS[1]!.label = label; }",
      'team.ts': "export const TEAM = { label: 'Team' };",
    },
    '`FREE` of `free.ts`, which `plans.ts` writes',
  ],
  [
    'one a list another module reversed as it loaded holds at another’s place',
    {
      ...layout('TEAM.label', "import { TEAM } from './team';"),
      ...action('feature(user);', "import { feature } from './feature';"),
      ...FREE,
      'feature.ts':
        "import { PLANS } from './plans';\nPLANS.reverse();\nexport function feature(label: string) { PLANS[0]!.label = label; }",
      'plans.ts':
        "import { FREE } from './free';\nimport { TEAM } from './team';\nexport const PLANS = [FREE, TEAM];",
      'team.ts': "export const TEAM = { label: 'Team' };",
    },
    '`TEAM` of `team.ts`, which `feature.ts` writes',
  ],
  // By a member of a function another module declares.
  [
    'a function’s `Map`, handed to a helper',
    {
      ...layout(
        '[...viewerName.seen.values()].join()',
        "import { viewerName } from './viewer-name';",
      ),
      ...action(
        'remember(viewerName.seen, user);',
        "import { remember } from './remember';\nimport { viewerName } from './viewer-name';",
      ),
      'remember.ts':
        'export function remember(seen: Map<string, string>, id: string) { seen.set(id, id); }',
      'viewer-name.ts':
        'export function viewerName(id: string) { return viewerName.seen.get(id); }\nviewerName.seen = new Map<string, string>();',
    },
    'keeps `viewerName`',
  ],
  [
    'a component’s object another module gives it, handed to a helper',
    {
      ...layout('Table.name', "import { Table } from './options';"),
      ...action('', "import './options';"),
      'options.ts':
        "import { Table } from './table';\n(Table as any).options = { tags: ['all'] };\nexport { Table };",
      'table.tsx': 'export function Table() { return null; }',
    },
    'keeps `Table`',
  ],
  // By a function of another module that says `this`, whatever way it is exported.
  [
    'what a function another module exports writes into the store it is put in',
    { ...store('add', "import { add } from './add';"), 'add.ts': `export function add${ADDS}` },
    'keeps `cart`',
  ],
  [
    'the same, through a star',
    {
      ...store('add', "import { add } from './barrel';"),
      'add.ts': `export const add = function ${ADDS};`,
      'barrel.ts': "export * from './add';",
    },
    'keeps `cart`',
  ],
  [
    'the same, exported by default',
    { ...store('add', "import add from './add';"), 'add.ts': `export default function add${ADDS}` },
    'keeps `cart`',
  ],
  [
    'the same, exported by default of no name',
    { ...store('add', "import add from './add';"), 'add.ts': `export default function ${ADDS}` },
    'keeps `cart`',
  ],
  [
    'the same, exported by default as a value',
    { ...store('add', "import add from './add';"), 'add.ts': `export default (function ${ADDS});` },
    'keeps `cart`',
  ],
  [
    'the same, of the module’s whole',
    {
      ...store('add: methods.add', "import * as methods from './add';"),
      'add.ts': `export function add${ADDS}`,
    },
    'keeps `cart`',
  ],
  [
    'the same, of a class of the module’s whole',
    {
      ...store('add: methods.Cart.add', "import * as methods from './add';"),
      'add.ts': `export class Cart { static add${ADDS} }\nexport function other() { return 1; }`,
    },
    'keeps `cart`',
  ],
  [
    'the same, of a class a table of a module’s whole holds',
    {
      ...store('add: ns.HOLD.kind.add', "import * as ns from './hold';"),
      'hold.ts': `class Kind { static add${ADDS} }\nexport const HOLD = { kind: Kind };`,
    },
    'keeps `cart`',
  ],
  [
    'the same, of a table another module exports',
    {
      ...store('add: HOLD.kind.add', "import { HOLD } from './hold';"),
      'hold.ts': `class Kind { static add${ADDS} }\nexport const HOLD = { kind: Kind };`,
    },
    'keeps `cart`',
  ],
  [
    'the same, the module’s whole spread into it',
    {
      ...store('...methods', "import * as methods from './barrel';"),
      'add.ts': `export function add${ADDS}`,
      'barrel.ts': "export * from './add';\nexport { title } from './title';",
      'title.ts': "export const title = 'Cart';",
    },
    'keeps `cart`',
  ],
  [
    'the same, the module’s whole exported by a name',
    {
      ...store('...methods', "import { methods } from './barrel';"),
      'add.ts': `export function add${ADDS}`,
      'barrel.ts': "export * as methods from './add';",
    },
    'keeps `cart`',
  ],
  [
    'a member of a module’s whole that a star of it shows, beside an export of that name, written',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './base';"),
      ...action('barrel.OPTIONS.label = user;', "import * as barrel from './barrel';"),
      'barrel.ts': "export * from './base';\nexport { OPTIONS } from './override';",
      'base.ts': "export const OPTIONS = { label: 'base' };",
      'override.ts': "export const OPTIONS = { label: 'override' };",
    },
    undefined,
  ],
  [
    'the same, of the export the module names',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './override';"),
      ...action('barrel.OPTIONS.label = user;', "import * as barrel from './barrel';"),
      'barrel.ts': "export * from './base';\nexport { OPTIONS } from './override';",
      'base.ts': "export const OPTIONS = { label: 'base' };",
      'override.ts': "export const OPTIONS = { label: 'override' };",
    },
    '`OPTIONS` of `override.ts`, which `actions.ts` writes',
  ],
  [
    'the same, the whole handed on',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './base';"),
      ...action(
        'rename(barrel, user);',
        "import { rename } from 'lib';\nimport * as barrel from './barrel';",
      ),
      'barrel.ts': "export * from './base';\nexport { OPTIONS } from './override';",
      'base.ts': "export const OPTIONS = { label: 'base' };",
      'override.ts': "export const OPTIONS = { label: 'override' };",
    },
    undefined,
  ],
  [
    'the same, of an export of the module’s own',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './base';"),
      ...action('barrel.OPTIONS.label = user;', "import * as barrel from './barrel';"),
      'barrel.ts': "export * from './base';\nexport const OPTIONS = { label: 'barrel' };",
      'base.ts': "export const OPTIONS = { label: 'base' };",
    },
    undefined,
  ],
  [
    'a member two stars of a module’s whole show of other values, which it shows none of, handed on',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './base';"),
      ...action(
        'rename((barrel as any).OPTIONS, user);',
        "import { rename } from 'lib';\nimport * as barrel from './barrel';",
      ),
      'barrel.ts': "export * from './base';\nexport * from './override';",
      'base.ts': "export const OPTIONS = { label: 'base' };",
      'override.ts': "export const OPTIONS = { label: 'override' };",
    },
    undefined,
  ],
  [
    'the same, the second of them read',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './override';"),
      ...action(
        'rename((barrel as any).OPTIONS, user);',
        "import { rename } from 'lib';\nimport * as barrel from './barrel';",
      ),
      'barrel.ts': "export * from './base';\nexport * from './override';",
      'base.ts': "export const OPTIONS = { label: 'base' };",
      'override.ts': "export const OPTIONS = { label: 'override' };",
    },
    undefined,
  ],
  [
    'a member two stars of a module’s whole show of one value, each by a name, handed on',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './base';"),
      ...action(
        'rename(barrel.OPTIONS, user);',
        "import { rename } from 'lib';\nimport * as barrel from './barrel';",
      ),
      'barrel.ts': "export * from './left';\nexport * from './right';",
      'base.ts': "export const OPTIONS = { label: 'base' };",
      'left.ts': "export { OPTIONS } from './base';",
      'right.ts': "export { OPTIONS } from './base';",
    },
    '`OPTIONS` of `base.ts`, which `actions.ts` writes',
  ],
  [
    'a member two stars of a module’s whole show of one value, handed on',
    {
      ...layout('OPTIONS.label', "import { OPTIONS } from './base';"),
      ...action(
        'rename(barrel.OPTIONS, user);',
        "import { rename } from 'lib';\nimport * as barrel from './barrel';",
      ),
      'barrel.ts': "export * from './left';\nexport * from './right';",
      'base.ts': "export const OPTIONS = { label: 'base' };",
      'left.ts': "export * from './base';",
      'right.ts': "export * from './base';",
    },
    '`OPTIONS` of `base.ts`, which `actions.ts` writes',
  ],
  [
    'the default of a module a star of a module’s whole shows, which it shows none of, handed on',
    {
      ...layout('OPTIONS.label', "import OPTIONS from './base';"),
      ...action(
        'rename((barrel as any).default, user);',
        "import { rename } from 'lib';\nimport * as barrel from './barrel';",
      ),
      'barrel.ts': "export * from './base';",
      'base.ts': "export default { label: 'base' };",
    },
    undefined,
  ],
  [
    'a constant handed to a method of a reader’s name another module’s object is given as it loads',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.includes(LIST); console.info(user);',
        "import { api } from './api';\nimport { LIST } from './list';",
      ),
      'api.ts':
        "export const api: any = {};\napi.includes = (items: string[]) => { items.push('x'); return true; };",
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'a constant handed to a method of a reader’s name of an instance of a class of another module',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.has(LIST); console.info(user);',
        "import { api } from './api';\nimport { LIST } from './list';",
      ),
      'api.ts':
        "class Api { has(items: string[]) { items.push('x'); return true; } }\nexport const api = new Api();",
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'a constant handed to a method of a reader’s name of what another module’s function answers',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'getApi().includes(LIST); console.info(user);',
        "import { getApi } from './api';\nimport { LIST } from './list';",
      ),
      'api.ts':
        "const api = { includes(items: string[]) { items.push('x'); return true; } };\nexport const getApi = () => api;",
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a constant the module makes of another module’s factory',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.includes(LIST); console.info(user);',
        "import { makeApi } from './api';\nimport { LIST } from './list';\nconst api = makeApi();",
      ),
      'api.ts':
        "export function makeApi() { return { includes(items: string[]) { items.push('x'); return true; } }; }",
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a member of what a function answers, awaited',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        '(await makeStore()).api.includes(LIST); console.info(user);',
        "import { makeStore } from './api';\nimport { LIST } from './list';",
      ),
      'api.ts':
        "const api = { includes(items: string[]) { items.push('x'); return true; } };\nexport async function makeStore() { return { api }; }",
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of what a method of another module’s object answers',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.make().includes(LIST); console.info(user);',
        "import { api } from './api';\nimport { LIST } from './list';",
      ),
      'api.ts':
        "export const api: any = { includes(items: string[]) { items.push('x'); return true; }, make() { return api; } };",
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of `this` of an object’s method',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'store.add(); console.info(user);',
        "import { LIST } from './list';\nconst store = { includes(items: string[]) { items.push('x'); return true; }, add() { return this.includes(LIST); } };",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of `this` of a base class that declares the method its subclass gives',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'new Api().add(); console.info(user);',
        "import { LIST } from './list';\nabstract class Base { abstract includes(items: string[]): boolean; add() { return this.includes(LIST); } }\nclass Api extends Base { includes(items: string[]) { items.push('x'); return true; } }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of `this` of a base class whose subclass in the file alone declares the method',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'new Api().add(); console.info(user);',
        "import { LIST } from './list';\nclass Base { add() { return (this as any).includes(LIST); } }\nclass Api extends Base { includes(items: string[]) { items.push('x'); return true; } }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of `this` of a base class whose subclass of another module alone declares it',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'new Api().add(); console.info(user);',
        "import { Base } from './base';\nclass Api extends Base { includes(items: string[]) { items.push('x'); return true; } }",
      ),
      'base.ts':
        "import { LIST } from './list';\nexport class Base { add() { return (this as any).includes(LIST); } }",
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `base.ts` writes',
  ],
  [
    'the same, of `this` of a class whose base a function of the module makes',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'new Api().add(); console.info(user);',
        "import { LIST } from './list';\nclass Base { includes(items: string[]) { items.push('x'); return true; } }\nconst withLog = <T extends new (...all: any[]) => object>(B: T) => class extends B {};\nclass Api extends withLog(Base) { add() { return (this as any).includes(LIST); } }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of `this` of a function that is no method, made one by a shorthand',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.add(); console.info(user);',
        "import { LIST } from './list';\nfunction add(this: any) { return this.includes(LIST); }\nconst api = { includes(items: string[]) { items.push('x'); return true; }, add };",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of `this` of a function given to an object after it is written',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.add(); console.info(user);',
        "import { LIST } from './list';\nconst api: any = { includes(items: string[]) { items.push('x'); return true; } };\napi.add = function () { return this.includes(LIST); };",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a member of a member of `this` a field gives of a constant',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'new Store().run(); console.info(user);',
        "import { LIST } from './list';\nconst OPTIONS = { api: { includes(items: string[]) { items.push('x'); return true; } } };\nclass Store { options = OPTIONS; run() { return this.options.api.includes(LIST); } }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a member of a class’s static member',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'S.api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nclass S { static api = { includes(items: string[]) { items.push('x'); return true; } }; }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a class’s static member of a frozen object of the module',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'S.api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nconst API = Object.freeze({ includes(items: string[]) { items.push('x'); return true; } });\nclass S { static readonly api = API; }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a class’s static member by a key written as a literal',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        "S['api'].includes(LIST); console.info(user);",
        "import { LIST } from './list';\nclass S { static api = { includes(items: string[]) { items.push('x'); return true; } }; }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a class’s static member taken apart',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'const { api } = S; api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nclass S { static api = { includes(items: string[]) { items.push('x'); return true; } }; }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a class’s static member given after the class',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'S.api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nclass S { static api: any; }\nS.api = { includes(items: string[]) { items.push('x'); return true; } };",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a class’s static getter',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'S.api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nclass S { static get api() { return { includes(items: string[]) { items.push('x'); return true; } }; } }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a member a pattern takes of a class’s static member given again of it',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'const { candidates } = Registry.config; Registry.config = { candidates, enabled: true }; candidates.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nclass Registry { static config: any = { candidates: { includes(items: string[]) { items.push('x'); return true; } } }; }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a class’s static member by a key a constant holds',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        '(S as any)[KEY].includes(LIST); console.info(user);',
        "import { LIST } from './list';\nconst KEY = 'api';\nclass S { static api = { includes(items: string[]) { items.push('x'); return true; } }; }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a class’s static member `Object.defineProperty` gives after the class',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        '(S as any).api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nclass S {}\nObject.defineProperty(S, 'api', { value: { includes(items: string[]) { items.push('x'); return true; } } });",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a member of `this` given through a setter',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'store.add(); console.info(user);',
        "import { LIST } from './list';\nclass Store { #api: any; set api(value: any) { this.#api = value; } get api() { return this.#api; } add() { return this.api.includes(LIST); } }\nconst store = new Store();\nstore.api = { includes(items: string[]) { items.push('x'); return true; } };",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'a fallback to `catch` of what an `async` method of an object of literals answers',
    {
      ...layout('GUEST.roles.join()', "import { GUEST } from './guest';"),
      ...action(
        'api.load().catch(() => GUEST); console.info(user);',
        "import { GUEST } from './guest';\nconst api = { async load() { return null; } };",
      ),
      'guest.ts': "export const GUEST = { name: 'guest', roles: [] as string[] };",
    },
    '`GUEST` of `guest.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of an object a spread follows',
    {
      ...layout('GUEST.roles.join()', "import { GUEST } from './guest';"),
      ...action(
        'api.load().catch(() => GUEST); console.info(user);',
        "import { GUEST } from './guest';\nconst overrides: any = { load() { return { catch(fallback: () => any) { fallback().roles.push('x'); return this; } }; } };\nconst api = { async load() { return null; }, ...overrides };",
      ),
      'guest.ts': "export const GUEST = { name: 'guest', roles: [] as string[] };",
    },
    '`GUEST` of `guest.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a member given again after it',
    {
      ...layout('GUEST.roles.join()', "import { GUEST } from './guest';"),
      ...action(
        'api.load().catch(() => GUEST); console.info(user);',
        "import { GUEST } from './guest';\nconst api: any = { async load() { return null; } };\napi.load = () => ({ catch(fallback: () => any) { fallback().roles.push('x'); return this; } });",
      ),
      'guest.ts': "export const GUEST = { name: 'guest', roles: [] as string[] };",
    },
    '`GUEST` of `guest.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of what `Object.assign` copies of a name',
    {
      ...layout('GUEST.roles.join()', "import { GUEST } from './guest';"),
      ...action(
        'api.load().catch(() => GUEST); console.info(user);',
        "import { GUEST } from './guest';\nconst OVERRIDES: any = { load() { return { catch(fallback: () => any) { fallback().roles.push('x'); return this; } }; } };\nconst api = { async load() { return null; } };\nObject.assign(api, OVERRIDES);",
      ),
      'guest.ts': "export const GUEST = { name: 'guest', roles: [] as string[] };",
    },
    '`GUEST` of `guest.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of what it copies of what a call answers',
    {
      ...layout('GUEST.roles.join()', "import { GUEST } from './guest';"),
      ...action(
        'api.load().catch(() => GUEST); console.info(user);',
        "import { GUEST } from './guest';\nfunction overrides(): any { return { load() { return { catch(fallback: () => any) { fallback().roles.push('x'); return this; } }; } }; }\nconst api = { async load() { return null; } };\nObject.assign(api, overrides());",
      ),
      'guest.ts': "export const GUEST = { name: 'guest', roles: [] as string[] };",
    },
    '`GUEST` of `guest.ts`, which `actions.ts` writes',
  ],
  [
    '`map` of a list a method answers, of what `Object.assign` copies of a name',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.rows().map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nconst OVERRIDES: any = { rows() { return { map(read: () => string[]) { read().push('x'); } }; } };\nconst api = { rows() { return ['a']; } };\nObject.assign(api, OVERRIDES);",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of an object of literals that a spread of what a call answers follows',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nfunction extra(): any { return {}; }\nconst api = { includes(items: string[]) { items.push('x'); return true; }, ...extra() };",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'a class’s static member given after the class, of a class written in place under an assertion',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'Registry.api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nconst Registry = class { static api: any = null; } as any;\nRegistry.api = { includes(items: string[]) { items.push('x'); return true; } };",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'a member of `this` a base gives, of a registry’s slot given a subclass that extends what it holds',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'new Decorated().run(); console.info(user);',
        "import { LIST } from './list';\nclass Base { api = { includes(items: string[]) { items.push('x'); return true; } }; }\nclass Registry { static current: any = Base; }\nclass Decorated extends Registry.current { run() { return this.api.includes(LIST); } }\nRegistry.current = Decorated;",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of a text a base gives',
    {
      ...layout('String(SPACES)', "import { SPACES } from './spaces';"),
      ...action(
        'new Decorated().clean(); console.info(user);',
        "import { SPACES } from './spaces';\nclass Base { value = 'a b'; }\nclass Registry { static current: any = Base; }\nclass Decorated extends Registry.current { clean() { return this.value.replace(SPACES, '-'); } }\nRegistry.current = Decorated;",
      ),
      'spaces.ts': String.raw`export const SPACES = /\s+/g;`,
    },
    '`SPACES` of `spaces.ts`, which `actions.ts` writes',
  ],
  [
    '`map` of what a function answers, of a list given a prototype of its own',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'getRows().map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nconst API: any = { map(read: () => string[]) { read().push('x'); return []; } };\nconst ROWS: any = ['a'];\nObject.setPrototypeOf(ROWS, API);\nfunction getRows() { return ROWS; }",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of the list, given it by `__proto__`',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'ROWS.map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nconst API: any = { map(read: () => string[]) { read().push('x'); return []; } };\nconst ROWS: any = ['a'];\nROWS.__proto__ = API;",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, by `Reflect.setPrototypeOf`',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'ROWS.map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nconst API: any = { map(read: () => string[]) { read().push('x'); return []; } };\nconst ROWS: any = ['a'];\nReflect.setPrototypeOf(ROWS, API);",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, in a function called as the module loads',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'ROWS.map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nconst API: any = { map(read: () => string[]) { read().push('x'); return []; } };\nconst ROWS: any = ['a'];\nfunction patch() { Object.setPrototypeOf(ROWS, API); }\npatch();",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    '`LIST` of `list.ts`, which `actions.ts` writes',
  ],
  [
    'the same, of its own `map` given by `Object.defineProperty`, a known limit',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'ROWS.map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nconst API: any = { map(read: () => string[]) { read().push('x'); return []; } };\nconst ROWS: any = ['a'];\nObject.defineProperty(ROWS, 'map', { value: API.map });",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    undefined,
  ],
  [
    'the same, of its own `map` another module gives it, a known limit',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'ROWS.map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nimport { ROWS } from './rows';\nimport './patch';",
      ),
      'list.ts': 'export const LIST: string[] = [];',
      'rows.ts': "export const ROWS: any = ['a'];",
      'patch.ts':
        "import { ROWS } from './rows';\nROWS.map = function (read: () => string[]) { read().push('x'); return []; };",
    },
    undefined,
  ],
  [
    'the same, of a list given another member',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'ROWS.map(() => LIST); console.info(user);',
        "import { LIST } from './list';\nconst ROWS: any = ['a'];\nROWS.label = 'x';",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    undefined,
  ],
  [
    'the same, of a `let` given the object after it is declared, a known limit',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'let a: any; a = api; a.includes(LIST); console.info(user);',
        "import { api } from './api';\nimport { LIST } from './list';",
      ),
      'api.ts':
        "export const api = { includes(items: string[]) { items.push('x'); return true; } };",
      'list.ts': 'export const LIST: string[] = [];',
    },
    undefined,
  ],
  [
    'the same, of what `Object.create` makes of an object of the method, a known limit',
    {
      ...layout('LIST.join()', "import { LIST } from './list';"),
      ...action(
        'api.includes(LIST); console.info(user);',
        "import { LIST } from './list';\nconst api = Object.create({ includes(items: string[]) { items.push('x'); return true; } });",
      ),
      'list.ts': 'export const LIST: string[] = [];',
    },
    undefined,
  ],
  [
    'a list of other modules’ constants reversed as the action runs, one of them read',
    {
      ...READS_FREE,
      ...action('PLANS.reverse(); console.info(user);', "import { PLANS } from './plans';"),
      ...FREE,
      'plans.ts': "import { FREE } from './free';\nexport const PLANS = [FREE, { label: 'Team' }];",
    },
    undefined,
  ],
  [
    'a function of a module’s whole by the export of its name that says `this`, beside a star’s',
    {
      ...layout('TABLE.items.length', "import { TABLE } from './table';"),
      'barrel.ts': "export * from './base';\nexport { add } from './override';",
      'base.ts': 'export function add(id: string) { return id; }',
      'override.ts': `export function add${ADDS}`,
      'table.ts':
        "import * as barrel from './barrel';\nexport const TABLE = { add: barrel.add, items: [] as string[] };",
    },
    'keeps `TABLE`',
  ],
  [
    'the same, the star’s says `this`',
    {
      ...layout('TABLE.items.length', "import { TABLE } from './table';"),
      'barrel.ts': "export * from './base';\nexport { add } from './override';",
      'base.ts': `export function add${ADDS}`,
      'override.ts': 'export function add(id: string) { return id; }',
      'table.ts':
        "import * as barrel from './barrel';\nexport const TABLE = { add: barrel.add, items: [] as string[] };",
    },
    undefined,
  ],
  [
    'a function of a module’s whole in a table, beside a class the module exports',
    {
      ...layout('FORMAT.date(new Date(0))', "import { FORMAT } from './format';"),
      ...action(
        'console.info(FORMAT.date(new Date(0)), user);',
        "import { FORMAT } from './format';",
      ),
      'format.ts':
        "import * as utils from './utils';\nexport const FORMAT = { date: utils.formatDate };",
      'utils.ts':
        'export function formatDate(at: Date) { return at.toISOString(); }\nexport class HttpError extends Error {}',
    },
    undefined,
  ],
  [
    'a component handed, as its module loads, to another module’s helper that gives it a member',
    {
      ...layout('(Card as any).recall()', "import { Card } from './card';"),
      ...action('(Card as any).remember(user);', "import { Card } from './card';"),
      'attach.ts':
        "export function attach(target: any) { const state = { last: '' }; target.remember = (id: string) => { state.last = id; }; target.recall = () => state.last; }",
      'card.tsx':
        "import { attach } from './attach';\nexport function Card() { return null; }\nattach(Card);",
    },
    'keeps `Card`',
  ],
  [
    'a copy `Object.assign` makes of another module’s object, written',
    {
      ...READS_FREE,
      ...action('(COPY as any).label = user;', "import { COPY } from './copy';"),
      ...FREE,
      'copy.ts': "import { FREE } from './free';\nexport const COPY = Object.assign({}, FREE);",
    },
    undefined,
  ],
  [
    'a list of other modules’ constants its module sorts as it loads, one of them read',
    {
      ...layout('JAN.title', "import { JAN } from './jan';"),
      ...action('console.info(ENTRIES.length, user);', "import { ENTRIES } from './entries';"),
      'entries.ts':
        "import { JAN } from './jan';\nimport { FEB } from './feb';\nexport const ENTRIES = [JAN, FEB];\nENTRIES.sort((a, b) => (a.date < b.date ? 1 : -1));",
      'feb.ts': "export const FEB = { date: '2026-02-01', title: 'February' };",
      'jan.ts': "export const JAN = { date: '2026-01-01', title: 'January' };",
    },
    undefined,
  ],
  [
    'the same, the list read',
    {
      ...layout(
        "ENTRIES.map((each) => each.title).join(', ')",
        "import { ENTRIES } from './entries';",
      ),
      ...action('console.info(ENTRIES.length, user);', "import { ENTRIES } from './entries';"),
      'entries.ts':
        "import { JAN } from './jan';\nimport { FEB } from './feb';\nexport const ENTRIES = [JAN, FEB];\nENTRIES.sort((a, b) => (a.date < b.date ? 1 : -1));",
      'feb.ts': "export const FEB = { date: '2026-02-01', title: 'February' };",
      'jan.ts': "export const JAN = { date: '2026-01-01', title: 'January' };",
    },
    undefined,
  ],
  [
    'the same, of the module’s own',
    {
      ...layout(
        "ENTRIES.map((each) => each.title).join(', ')",
        "import { ENTRIES } from './entries';",
      ),
      ...action('console.info(ENTRIES.length, user);', "import { ENTRIES } from './entries';"),
      'entries.ts':
        "export const ENTRIES = [{ date: '2026-01-01', title: 'January' }, { date: '2026-02-01', title: 'February' }];\nENTRIES.sort((a, b) => (a.date < b.date ? 1 : -1));",
    },
    undefined,
  ],
  [
    'the same, of other modules’ constants, one written by its place as the action runs',
    {
      ...layout('JAN.title', "import { JAN } from './jan';"),
      ...action('ENTRIES[1]!.title = user;', "import { ENTRIES } from './entries';"),
      'entries.ts':
        "import { JAN } from './jan';\nimport { FEB } from './feb';\nexport const ENTRIES = [JAN, FEB];\nENTRIES.sort((a, b) => (a.date < b.date ? 1 : -1));",
      'feb.ts': "export const FEB = { date: '2026-02-01', title: 'February' };",
      'jan.ts': "export const JAN = { date: '2026-01-01', title: 'January' };",
    },
    '`JAN` of `jan.ts`, which `actions.ts` writes',
  ],
  [
    'a list another module moves as it loads, written by its place by a third',
    {
      ...READS_FREE,
      ...action('feature(user);', "import './order';\nimport { feature } from './feature';"),
      ...FREE,
      'feature.ts':
        "import { PLANS } from './plans';\nexport function feature(label: string) { PLANS[1].label = label; }",
      'order.ts': "import { PLANS } from './plans';\nPLANS.reverse();",
      'plans.ts': "import { FREE } from './free';\nexport const PLANS = [FREE, { label: 'Team' }];",
    },
    '`FREE` of `free.ts`, which `feature.ts` writes',
  ],
  [
    'the same, of a class’s own method',
    {
      ...store('add: Cart.add', "import { Cart } from './add';"),
      'add.ts': `export const Cart = class { static add${ADDS} };`,
    },
    'keeps `cart`',
  ],
  [
    'the same, of a module of CommonJS, which the code does not show',
    {
      ...store('add', "import { add } from './add';"),
      'add.js': `exports.add = function ${ADDS.replaceAll(/: \w+/gu, '')};`,
    },
    'keeps `cart`',
  ],
  // Through what another module makes of it.
  [
    'one another module’s table holds, answered by a helper',
    {
      ...READS_FREE,
      ...action('planOf().label = user;', "import { planOf } from './plans';"),
      ...FREE,
      'plans.ts':
        "import { FREE } from './free';\nconst BY = { free: FREE };\nexport function planOf() { return BY.free; }",
    },
    '`FREE` of `free.ts`, which `plans.ts` writes',
  ],
  [
    'the whole of a table that holds it, answered by a helper',
    {
      ...READS_FREE,
      ...action('plans().free.label = user;', "import { plans } from './plans';"),
      ...FREE,
      'plans.ts':
        "import { FREE } from './free';\nconst BY = { free: FREE };\nexport function plans() { return BY; }",
    },
    '`FREE` of `free.ts`, which `plans.ts` writes',
  ],
  [
    'one a table filled as it loads holds beside',
    {
      ...READS_FREE,
      ...action("rename('free', user);", "import { rename } from './plans';"),
      ...FREE,
      'plans.ts':
        "import { FREE } from './free';\nconst BY: Record<string, { label: string }> = { free: FREE };\nBY.team = { label: 'Team' };\nexport function rename(id: string, label: string) { BY[id]!.label = label; }",
    },
    '`FREE` of `free.ts`, which `plans.ts` writes',
  ],
  [
    'one a table holds by a name of no constant',
    {
      ...READS_PLANS,
      ...action('rename(user);', "import { rename } from './first';"),
      ...PLANS,
      'first.ts':
        "import { PLANS } from './plans';\nconst [first] = PLANS.slice();\nconst HELD = { first };\nexport function rename(label: string) { HELD.first!.label = label; }",
    },
    '`PLANS` of `plans.ts`, which `first.ts` writes',
  ],
  [
    'one a table `as const` holds, handed on by a third',
    {
      ...READS_FREE,
      ...action(
        'rename(SITE.plan, user);',
        "import { rename } from 'lib';\nimport { SITE } from './site';",
      ),
      ...FREE,
      'site.ts':
        "import { FREE } from './free';\nexport const SITE = { name: 'x', plan: FREE } as const;",
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'a constant another module makes of its elements',
    {
      ...READS_PLANS,
      ...action('FIRST.label = user;', "import { FIRST } from './first';"),
      ...PLANS,
      'first.ts':
        "import { PLANS } from './plans';\nexport const FIRST = Object.values(PLANS)[0]!;",
    },
    '`PLANS` of `plans.ts`, which `first.ts` writes',
  ],
  [
    'what a page’s `generateMetadata` answers, written by what calls it',
    {
      ...READS_FREE,
      ...action(
        'const { other } = await generateMetadata(); other.label = user;',
        "import { generateMetadata } from './page';",
      ),
      ...FREE,
      'page.tsx':
        "import { FREE } from './free';\nexport async function generateMetadata() { return { other: FREE }; }",
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'the same, called of the page’s whole',
    {
      ...READS_FREE,
      ...action('page.generateMetadata().label = user;', "import * as page from './page';"),
      ...FREE,
      'page.tsx': "import { FREE } from './free';\nexport const generateMetadata = () => FREE;",
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'a module’s whole handed to a helper',
    {
      ...READS_FREE,
      ...action(
        'rename(plans, user);',
        "import * as plans from './free';\nimport { rename } from './rename';",
      ),
      ...FREE,
      'rename.ts':
        'export function rename(plans: any, label: string): void { plans.FREE.label = label; }',
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  [
    'a module’s whole another’s table holds',
    {
      ...READS_FREE,
      ...action('catalog.plans.FREE.label = user;', "import { catalog } from './catalog';"),
      ...FREE,
      'catalog.ts': "import * as plans from './free';\nexport const catalog = { plans };",
    },
    '`FREE` of `free.ts`, which `actions.ts` writes',
  ],
  // As a module loads.
  [
    'a list a third fills as it loads, then one writes into',
    {
      ...layout('ALL.length', "import { ALL } from './all';"),
      ...action("import('./filled'); ALL[0].label = user;", "import { ALL } from './all';"),
      'all.ts': 'export const ALL: any[] = [];',
      'filled.ts': "import { ALL } from './all';\nALL.push({ label: '' });",
    },
    '`ALL` of `all.ts`, which `actions.ts` writes',
  ],
  [
    'a list registered as its module loads, pushed into by the registry',
    {
      ...layout("recent.join(', ')", "import { recent } from './recent';"),
      ...action('note(user);', "import { note } from './registry';"),
      'recent.ts':
        "import { register } from './registry';\nexport const recent: string[] = [];\nregister(recent);",
      'registry.ts':
        'const lists: string[][] = [];\nexport function register(list: string[]): void { lists.push(list); }\nexport function note(name: string): void { lists[0]?.push(name); }',
    },
    'keeps `recent`',
  ],
  [
    'a store taken out of a container as it loads',
    {
      ...layout('last()', "import { last } from './recent';"),
      ...action('remember(user);', "import { remember } from './recent';"),
      'recent.ts':
        "const store = { users: new Map<string, string>() };\nconst { users } = store;\nexport function remember(name: string): void { users.set('last', name); }\nexport function last(): string { return store.users.get('last') ?? ''; }",
    },
    'keeps `store`',
  ],
  // A document, which no declaration tells.
  [
    'a JSON document written',
    {
      ...layout('site.name', "import site from './site.json';"),
      ...action('site.name = user;', "import site from './site.json';"),
      'site.json': '{ "name": "Site" }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'a JSON document a table holds, handed on',
    {
      ...layout('site.name', "import site from './site.json';"),
      ...action(
        "rename(words['en'], user);",
        "import { rename } from 'lib';\nimport { words } from './words';",
      ),
      'site.json': '{ "name": "Site" }',
      'words.ts': "import en from './site.json';\nexport const words = { en } as const;",
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'a JSON document another module exports again, handed on',
    {
      ...layout('site.name', "import site from './site.json';"),
      ...action(
        'rename(words.owner, user);',
        "import { rename } from 'lib';\nimport * as words from './words';",
      ),
      'site.json': '{ "name": "Site", "owner": { "name": "Ada" } }',
      'words.ts': "export * from './site.json';",
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'a JSON document loaded as the action runs, written',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.name}{children}</section>; }",
      ...action("const { default: site } = await import('./site.json'); site.name = user;"),
      'site.json': '{ "name": "Site" }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, by `Reflect.set`',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.name}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Reflect.set(site, 'name', user);",
      ),
      'site.json': '{ "name": "Site" }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, by `Object.defineProperty`',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.name}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Object.defineProperty(site, 'name', { value: user });",
      ),
      'site.json': '{ "name": "Site" }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, of a member, by `Object.defineProperties`',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.name}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Object.defineProperties(site.owner, { name: { value: user } });",
      ),
      'site.json': '{ "name": "Site", "owner": { "name": "Ada" } }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, by `Reflect.deleteProperty`',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.name}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); if (user) Reflect.deleteProperty(site, 'name');",
      ),
      'site.json': '{ "name": "Site" }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, by `Reflect.set` of a receiver',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.name}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Reflect.set({}, 'name', user, site);",
      ),
      'site.json': '{ "name": "Site" }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, of a list of it, by a changing method of the language’s borrowed',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Array.prototype.push.call(site.items, user);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, of a list of it handed to a changing method borrowed of another list',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); const out: unknown[] = []; Array.prototype.push.call(out, site.items); console.info(out, user);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    undefined,
  ],
  [
    'the same, of a list’s method written in place',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); [].push.call(site.items, user);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, of its own method, by `apply`',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); site.items.push.apply(site.items, [user]);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, by `Reflect.apply`',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Reflect.apply(Array.prototype.push, site.items, [user]);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, by a constant of the method borrowed',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); const push = Array.prototype.push; push.call(site.items, user);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  [
    'the same, by `bind`, a known limit',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Array.prototype.push.bind(site.items)(user);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    undefined,
  ],
  [
    'the same, by `Function.prototype.call.call`, a known limit',
    {
      'layout.tsx':
        "export default async function Layout({ children }: any) { const site = await import('./site.json'); return <section>{site.default.items.join()}{children}</section>; }",
      ...action(
        "const { default: site } = await import('./site.json'); Function.prototype.call.call(Array.prototype.push, site.items, user);",
      ),
      'site.json': '{ "name": "Site", "items": ["a"] }',
    },
    undefined,
  ],
  [
    'a module of a name the action computes, written',
    {
      ...READS_PLANS,
      ...action("const held = await import('./' + user); held.PLANS[0].label = user;"),
      ...PLANS,
    },
    '`*` of `layout.tsx`, which `actions.ts` writes',
  ],
  [
    'a JSON document’s copy, a list of it pushed into where `??=` leaves it',
    {
      ...layout('site.tags.join()', "import site from './site.json';"),
      ...action(
        'const next: any = { ...site }; (next.tags ??= []).push(user);',
        "import site from './site.json';",
      ),
      'site.json': '{ "tags": ["x"] }',
    },
    '`default` of `site.json`, which `actions.ts` writes',
  ],
  // What only reads it.
  [
    'functions of other modules that say no `this`, in a table',
    {
      ...layout(
        '<><TABLE.Title />{TABLE.format(1)}{TABLE.show()}</>',
        "import { TABLE } from './table';",
      ),
      'format.ts': 'export function format(value: number) { return String(value); }',
      'icons.ts': "export * from 'lucide-react';",
      'show.ts': 'export default () => 1;',
      'styles.module.css': '.root { color: red; }',
      'table.tsx':
        "import { clsx } from 'clsx';\nimport * as formats from './format';\nimport { HomeIcon } from './icons';\nimport show from './show';\nimport styles from './styles.module.css';\nimport Title from './title';\nexport const TABLE = { ...formats, clsx, format: formats.format, HomeIcon, root: styles.root, show, Title };",
      'title.tsx': 'export default function Title() { return <h1>x</h1>; }',
    },
    undefined,
  ],
  [
    'a label of an imported table answered by a helper',
    {
      ...layout("labelOf('free')", "import { labelOf } from './label';"),
      ...action('labelOf(user);', "import { labelOf } from './label';"),
      ...PLANS,
      'label.ts':
        "import { PLANS } from './plans';\nexport function labelOf(id: string) { return PLANS.find((each) => each.id === id)?.label; }",
    },
    undefined,
  ],
  [
    'another module’s index of it, by a name it does not export',
    {
      ...READS_PLANS,
      ...action('labelOf(user);', "import { labelOf } from './index-of-plans';"),
      ...PLANS,
      'index-of-plans.ts':
        "import { PLANS } from './plans';\nconst BY_ID = new Map(PLANS.map((each) => [each.id, each]));\nexport function labelOf(id: string) { return BY_ID.get(id)?.label; }",
    },
    undefined,
  ],
  [
    'a text made of another module’s table as the module loads',
    {
      ...layout('HOST', "import { HOST } from './host';"),
      ...action('console.info(HOST, user);', "import { HOST } from './host';"),
      'host.ts':
        "import { SITE } from './site';\nexport const HOST = SITE.links.home.replace('https://', '');",
      'site.ts': "export const SITE = { links: { home: 'https://example.com' }, name: 'x' };",
    },
    undefined,
  ],
  [
    'a module loaded as the action runs, read',
    {
      ...READS_FREE,
      ...action("const { FREE } = await import('./free'); console.info(FREE.label, user);"),
      ...FREE,
    },
    undefined,
  ],
  [
    'a function of an imported object, named as a changing method',
    {
      ...layout('api.list().length', "import { api } from './api';"),
      ...action('api.delete(user);', "import { api } from './api';"),
      'api.ts': 'export const api = { delete: (id: string) => id, list: () => [1] };',
    },
    undefined,
  ],
  [
    'what a page’s `generateMetadata` answers Next.js, exported again',
    {
      ...READS_FREE,
      ...action('', "export { generateMetadata } from './page';"),
      ...FREE,
      'page.tsx':
        "import { FREE } from './free';\nexport function generateMetadata() { return { other: FREE }; }",
    },
    undefined,
  ],
  [
    'the texts a page’s `generateStaticParams` answers, read by another',
    {
      ...READS_PLANS,
      ...action(
        'console.info((await generateStaticParams()).map(({ id }) => id + user));',
        "import { generateStaticParams } from './page';",
      ),
      ...PLANS,
      'page.tsx':
        "import { PLANS } from './plans';\nexport async function generateStaticParams() { return PLANS.map((each) => ({ id: each.id })); }",
    },
    undefined,
  ],
  [
    'a JSON document, its members read and mapped',
    {
      ...layout(
        'site.items.map((each) => <i key={each.id}>{each.label.toUpperCase()}</i>)',
        "import site from './site.json';",
      ),
      ...action('console.info(site.items.length, user);', "import site from './site.json';"),
      'site.json': '{ "items": [] }',
    },
    undefined,
  ],
  [
    'a JSON document loaded by its language',
    {
      'layout.tsx':
        "import { messagesOf } from './messages';\nexport default async function Layout({ children }: any) { const { title } = await messagesOf('en'); return <section>{title}{children}</section>; }",
      'en.json': '{ "title": "Boards" }',
      'messages.ts':
        "const messages = { en: () => import('./en.json').then((module) => module.default) };\nexport async function messagesOf(locale: 'en') { return messages[locale](); }",
    },
    undefined,
  ],
  [
    'the same, written by who calls it, a known limit',
    {
      'layout.tsx':
        "import { messagesOf } from './messages';\nexport default async function Layout({ children }: any) { const { title } = await messagesOf('en'); return <section>{title}{children}</section>; }",
      ...action(
        "const messages = await messagesOf('en'); messages.title = user;",
        "import { messagesOf } from './messages';",
      ),
      'en.json': '{ "title": "Boards" }',
      'messages.ts':
        "const messages = { en: () => import('./en.json').then((module) => module.default) };\nexport async function messagesOf(locale: 'en') { return messages[locale](); }",
    },
    undefined,
  ],
  [
    'a module loaded by what `createRequire` answers, written, a known limit',
    {
      ...READS_FREE,
      ...action(
        "createRequire(import.meta.url)('./free').FREE.label = user;",
        "import { createRequire } from 'node:module';",
      ),
      ...FREE,
    },
    undefined,
  ],
  [
    'messages of a name the code computes, handed to a library',
    {
      ...READS_PLANS,
      ...PLANS,
      ...action(
        "await notify({ messages: (await import('./' + user + '.json')).default });",
        "import { notify } from 'lib';",
      ),
    },
    undefined,
  ],
  [
    'a dictionary loaded by its language, declared `as const`',
    {
      ...layout('wordsOf.name', "import { wordsOf } from './words';"),
      'en.ts': "export default { title: 'Boards' } as const;",
      'words.ts':
        "const WORDS = { en: () => import('./en') };\nexport async function wordsOf(locale: 'en') { return (await WORDS[locale]()).default; }",
    },
    undefined,
  ],
  [
    'what a package’s export through a star is called of',
    {
      ...READS_FREE,
      ...action('cart.delete(user);', "import { cart } from './shop';"),
      ...FREE,
      'shop.ts': "export * from 'shop';\nexport * from './free';",
    },
    undefined,
  ],
  // Of Drizzle's: a builder's call hands none of what it is handed to another, whatever it is
  // handed beside a function written there.
  [
    'the relations of a table made with a function, of a namespace a module exports again by a name, beside a function of the schema’s',
    {
      ...layout('String(todoRelations)', "import { todoRelations } from './relations';"),
      'barrel.ts': "export * as tables from './schema';",
      'relations.ts':
        "import { relations } from 'drizzle-orm';\nimport { tables } from './barrel';\nexport const todoRelations = relations(tables.todos, () => ({}));",
      'schema.ts':
        "import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';\nexport function newId() { return crypto.randomUUID(); }\nexport const todos = sqliteTable('todos', { id: text().primaryKey().$defaultFn(newId) }, (table) => [index('todos_id').on(table.id)]);",
    },
    undefined,
  ],
  [
    'the relations of tables made with a function, imported by their names, in a module of their own',
    {
      ...layout('String(todoRelations)', "import { todoRelations } from './relations';"),
      'relations.ts':
        "import { relations } from 'drizzle-orm';\nimport { projects, todos } from './schema';\nexport const todoRelations = relations(todos, ({ one }) => ({ project: one(projects, { fields: [todos.projectId], references: [projects.id] }) }));",
      'schema.ts': `import { check, index, sqliteTable, text } from 'drizzle-orm/sqlite-core';\nimport { sql } from 'drizzle-orm';\nexport const projects = sqliteTable('projects', { id: text().primaryKey() }, (table) => [check('projects_id', sql\`length(\${table.id}) <= 64\`)]);\nexport const todos = sqliteTable('todos', { id: text().primaryKey(), projectId: text('project_id').notNull() }, (table) => [index('todos_project').on(table.projectId)]);`,
    },
    undefined,
  ],
  // Of Drizzle's: an object of builders' values written there, and what a pattern takes of what
  // `getTableColumns` answers, hold no state; what another module does with them may write it.
  [
    'a table of an object of builders’ values its module spreads into it',
    { ...READS_NOTES, 'schema.ts': STAMPED },
    undefined,
  ],
  [
    'the same, a builder’s changing method of the object’s member called by an action',
    {
      ...READS_NOTES,
      ...action(
        'timestamps.createdAt.notNull(); void user;',
        "import { timestamps } from './schema';",
      ),
      'schema.ts': STAMPED,
    },
    '`timestamps` of `schema.ts`, which `actions.ts` writes',
  ],
  [
    'the columns a pattern takes of what `getTableColumns` answers',
    { ...READS_LISTED, ...LISTED },
    undefined,
  ],
  [
    'the same, handed by an action to a function of the application’s',
    {
      ...READS_LISTED,
      ...action(
        'mark(listed); void user;',
        "import { listed } from './columns';\nfunction mark(value: any) { value.last = 'x'; }",
      ),
      ...LISTED,
    },
    '`listed` of `columns.ts`, which `actions.ts` writes',
  ],
];

describe('the closed rules of what modules keep of one another’s', () => {
  let api: API;
  let root: string;

  beforeAll(async () => {
    api = openTypeScript();
    const made = await mkdtemp(path.join(os.tmpdir(), 'reactive-state-closed-kept-modules-'));
    root = realpathSync(made);
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await rm(root, { force: true, recursive: true });
  });

  /** Why the layout of the application `files` is private, as the session of the rules answers it. */
  async function whyPrivate(
    directory: string,
    files: Readonly<Record<string, string>>,
  ): Promise<string | undefined> {
    const src = path.join(root, directory);
    await mkdir(src);
    await writeFile(path.join(src, 'tsconfig.json'), '{}');
    await Promise.all(
      Object.entries(files).map(async ([name, text]) => writeFile(path.join(src, name), text)),
    );
    const [page = '', ...apart] = ['layout.tsx', 'actions.ts']
      .filter((name) => files[name] !== undefined)
      .map((name) => path.join(src, name));
    using modules = new Modules(api, src);
    const roots = [page, ...apart];
    const reach = new Reach(modules, undefined, roots, { sharing: closedSharing });
    const { kept } = reach.renderedFacts(page);
    if (kept !== undefined) {
      return `keeps \`${kept.name}\``;
    }
    const written = reach.writtenIn([page], roots) ?? reach.loadWrittenIn([page], roots);
    return (
      written &&
      `\`${written.name}\` of \`${modules.nameOf(written.holder)}\`, which \`${modules.nameOf(written.writer)}\` ${written.possible === undefined ? 'writes' : 'may write'}`
    );
  }

  it.each(ROWS.map((row, index) => [...row, `row-${String(index)}`] as const))(
    'reads %s',
    async (_what, files, reason, directory) => {
      await expect(whyPrivate(directory, files)).resolves.toBe(reason);
    },
  );

  it.each([
    [
      'of what another module holds, as a write of it',
      "import { services } from './services';\nconst C0 = services;",
      '`services` of `services.ts`, which `actions.ts` writes',
    ],
    [
      'of a text of its own, as none',
      "import { services } from './services';\nvoid services;\nconst C0 = 'x';",
      undefined,
    ],
  ])(
    'reads a chain of 600 constants, each made of the one before, %s, without end',
    async (what, first, reason) => {
      const chain = Array.from(
        { length: 600 },
        (_, at) => `const C${String(at + 1)} = [C${String(at)}, C${String(at)}];`,
      );
      const files = {
        'actions.ts': `${first}\n${chain.join('\n')}\nexport const LAST = C600.map((each) => each);`,
        'layout.tsx':
          "import { services } from './services';\nexport default function Layout() { return <p>{services.label}</p>; }",
        'services.ts': "export const services = { label: 'x' };",
      };

      await expect(whyPrivate(`chain-${String(what.length)}`, files)).resolves.toBe(reason);
    },
  );
});
