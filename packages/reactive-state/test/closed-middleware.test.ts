import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isFunctionDeclaration } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { defaultReadings } from '../src/compiler/answering-readings.ts';
import { closedMiddleware } from '../src/compiler/closed-middleware.ts';
import { ReactiveCompileError } from '../src/compiler/errors.ts';
import { readMiddleware } from '../src/compiler/middleware.ts';
import { Modules } from '../src/compiler/modules.ts';
import type { Readings } from '../src/compiler/readings.ts';
import { bindingIdentifiers } from '../src/compiler/scope.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';

/**
 * The closed rule of what both parts of a route middleware bind that the code may write
 * (`closed-middleware.ts`), which a compile answers by, each row a middleware whose split asks it:
 * what it refuses, a write of one part's copy, which the other's would not hold; what it refuses in a
 * form it reads no further; what it takes; and what it takes that the analyses that answered before
 * it, deleted, refused. And each route middleware of this repository, none of which it refuses.
 */

/** A middleware: what its guard runs ahead of `next`, and what its header is of after it. */
interface Row {
  readonly what: string;
  /** Its context's parameter: `{ params }`, where none is given. */
  readonly context?: string;
  /** Its constants, which both parts may read. */
  readonly constants?: string;
  readonly guard?: string;
  readonly header: string;
}

/** A write of one part's copy, which it refuses as the analyses before it did. */
const WRITTEN: readonly (Row & { readonly of: string })[] = [
  {
    constants: "const options = { mode: 'x' };",
    guard: "options.mode = 'y';",
    header: 'options.mode',
    of: "const options = { mode: 'x' };",
    what: 'an object of a constant',
  },
  {
    constants: "const tags = params.id ? ['x'] : [];",
    guard: "tags.push('y');",
    header: 'tags.length',
    of: "const tags = params.id ? ['x'] : [];",
    what: 'a list a constant may make',
  },
  {
    constants: 'const tags = params.tags ?? [];',
    guard: "tags.push('x');",
    header: 'tags.length',
    of: 'const tags = params.tags ?? [];',
    what: 'one it makes where there is no param',
  },
  {
    constants: 'const id = params.id, options = { n: 0 };',
    guard: 'options.n = 1;',
    header: 'id + options.n',
    of: 'const id = params.id, options = { n: 0 };',
    what: 'an object of a statement’s second constant',
  },
  {
    constants: 'const { id: { tags = [] } } = params;',
    guard: "tags.push('x');",
    header: 'tags.length',
    of: 'const { id: { tags = [] } } = params;',
    what: 'a list a default of a pattern within a pattern makes',
  },
  {
    constants: 'const { tags = [] } = params;',
    guard: "tags.push('x');",
    header: 'tags.length',
    of: 'const { tags = [] } = params;',
    what: 'one a default of a constant’s pattern makes',
  },
  {
    constants: 'const { of } = { in: { of: { n: 0 } } }.in;',
    guard: 'of.n = 1;',
    header: 'of.n',
    of: 'const { of } = { in: { of: { n: 0 } } }.in;',
    what: 'an object of a member read off one written there',
  },
  {
    constants: 'const { of = params.id ? { in: { n: 0 } }.in : null } = params;',
    guard: 'if (of) of.n = 1;',
    header: 'of?.n',
    of: 'const { of = params.id ? { in: { n: 0 } }.in : null } = params;',
    what: 'one read off another in an arm of such a default',
  },
  {
    context: '{ params: { tags = [] } }',
    guard: "tags.push('x');",
    header: 'tags.length',
    of: 'tags',
    what: 'one a default of the context’s pattern makes',
  },
  ...[
    ["params.title = 'x';", 'a member assigned'],
    ["params['title'] += 'x';", 'one an operator assigns, by a key'],
    ['params.page++;', 'one counted'],
    ['delete (params as { title?: string }).title;', 'one deleted, of `params` asserted'],
    ["[params.title] = ['x'];", 'one a pattern assigns'],
    ["for (params.title of ['x']) void 0;", 'one a loop assigns'],
    ["params.__defineGetter__('title', () => 'x');", 'one a method every object has defines'],
    ["const all = params; all.title = 'x';", 'one of another name of `params`'],
    ['await check(params);', '`params` handed to a call that may write them'],
    ['await check({ params });', 'what holds them handed to one'],
  ].map(([guard = '', what = '']) => ({ guard, header: 'params.title', of: 'params', what })),
  {
    context: "{ params, params: { own = ((params as { title?: string }).title = 'x') } }",
    guard: 'await check(params.title, own);',
    header: 'params.title',
    of: 'params',
    what: 'a write of `params` in the context’s own pattern',
  },
  {
    context: 'context',
    guard: "context.params.title = 'x';",
    header: 'context.params.title',
    of: 'context',
    what: 'a member of the `params` of the context bound whole',
  },
];

/**
 * What it refuses, and the analyses before it took, as it reads no further whether the code writes
 * what the two hold: in most rows it does not, and in the others the analyses missed the write.
 */
const STRICTER: readonly (Row & { readonly of: string })[] = [
  {
    constants: 'const options = { allowed: false }; const { allowed } = options;',
    guard: 'options.allowed = await check();',
    header: 'allowed',
    of: 'const options = { allowed: false };',
    what: 'one whose primitive is copied before the write',
  },
  {
    constants: 'const of = params.id ? { in: { n: 0 } }.in : null;',
    guard: 'if (of) of.n = 1;',
    header: 'of?.n',
    of: 'const of = params.id ? { in: { n: 0 } }.in : null;',
    what: 'one read off another in an arm, which the code writes',
  },
  {
    constants: 'const of = (0, { n: 0 });',
    guard: 'of.n = 1;',
    header: 'of.n',
    of: 'const of = (0, { n: 0 });',
    what: 'one a comma answers, which the code writes',
  },
  {
    constants: 'const [first, ...rest] = params.id;',
    guard: 'await check(first, rest.length);',
    header: 'rest.length',
    of: 'const [first, ...rest] = params.id;',
    what: 'one a rest of a constant’s pattern makes',
  },
  {
    constants: "const label = { x: 'X', y: 'Y' }[params.mode];",
    guard: 'await check(label);',
    header: 'label',
    of: "const label = { x: 'X', y: 'Y' }[params.mode];",
    what: 'text of a table written there',
  },
  {
    constants: "const label = { x: 'X', y: 'Y' }[params.mode] ?? 'none';",
    guard: 'await check(label);',
    header: 'label',
    of: "const label = { x: 'X', y: 'Y' }[params.mode] ?? 'none';",
    what: 'such text, or other',
  },
  {
    context: '{ params: { tags = [] } }',
    guard: 'await check(tags.length);',
    header: 'tags.length',
    of: 'tags',
    what: 'one a default of the context’s pattern makes, only read',
  },
  {
    constants: 'const { id, ...rest } = params;',
    guard: 'await check(id, rest.mode);',
    header: 'rest.mode',
    of: 'const { id, ...rest } = params;',
    what: 'a rest of `params`, only read',
  },
  {
    constants: 'const { decision } = { decision: { id: params.id } };',
    guard: 'await check(decision.id);',
    header: 'decision.id',
    of: 'const { decision } = { decision: { id: params.id } };',
    what: 'an object a pattern takes of one written there, only read',
  },
  {
    constants: "const roles = { a: ['x', 'y'], b: ['x'] };",
    guard: "await check(roles.a.includes('x'));",
    header: "roles.b.join(', ')",
    of: "const roles = { a: ['x', 'y'], b: ['x'] };",
    what: 'a table of lists, only read',
  },
  {
    constants: "const options = { mode: 'x' }; const read = (of) => of.mode;",
    guard: 'await check(read(options));',
    header: 'options.mode',
    of: "const options = { mode: 'x' };",
    what: 'one handed to a function of the middleware’s own that only reads it',
  },
  {
    constants: "const tags = ['x'];",
    guard: 'await check(String(tags));',
    header: 'tags.length',
    of: "const tags = ['x'];",
    what: 'a list whose text is made of it',
  },
  {
    constants: 'const options = { allowed: false }; const copied = { allowed: options.allowed };',
    guard: 'options.allowed = await check();',
    header: 'copied.allowed',
    of: 'const options = { allowed: false };',
    what: 'one whose primitive another object holds, copied before the write',
  },
  {
    constants: 'const options = { allowed: false }; const copied = { ...options };',
    guard: 'copied.allowed = await check();',
    header: 'options.allowed',
    of: 'const options = { allowed: false };',
    what: 'one a copy of which the code writes',
  },
  {
    constants: "const plan = params.mode === 'draft' ? null : { name: 'pro' };",
    guard: 'if (plan === null) await check();',
    header: 'plan?.name',
    of: "const plan = params.mode === 'draft' ? null : { name: 'pro' };",
    what: 'an object or nothing, tested whole',
  },
  {
    constants: 'const state = { granted: false }, label = params.mode;',
    guard: 'state.granted = await check();',
    header: 'label',
    of: 'const state = { granted: false }, label = params.mode;',
    what: 'one the guard alone reads, of a statement whose other constant the host reads',
  },
  {
    constants: 'const holder = { options: { n: 0 } }; const { options } = holder;',
    guard: 'holder.options = { n: await check() };',
    header: 'options.n',
    of: 'const holder = { options: { n: 0 } };',
    what: 'one whose place in its holder is given another',
  },
  {
    constants: 'const holder = { options: { n: 0 }, other: { n: 0 } }; const { options } = holder;',
    guard: 'holder.other.n = await check();',
    header: 'options.n',
    of: 'const holder = { options: { n: 0 }, other: { n: 0 } };',
    what: 'one beside which its holder’s other object is written',
  },
  ...[
    ['await check(Object.keys(params).length);', 'their keys'],
    ['await check(JSON.stringify(params));', 'their JSON'],
    ["await check('id' in params);", 'whether they hold a key'],
    ["await check(params.hasOwnProperty('id'));", 'whether they hold one, asked of themselves'],
    ["params.valueOf().id = 'x';", 'their `valueOf()`, which is them, written'],
    ["(params.valueOf as () => typeof params)().id = 'x';", 'their `valueOf()`, asserted'],
    ["params.valueOf``.id = 'x';", 'their `valueOf`, a tag'],
    ['for (const key in params) await check(key);', 'a loop over them'],
    ['await check({ ...params });', 'a copy of them handed on'],
    ['const all = params; await check(all.id);', 'another name of them'],
    ['const { id, ...rest } = params; await check(id, rest.mode);', 'a pattern of a rest'],
    ['const read = (all) => all.id; await check(read(params));', 'a function that only reads them'],
    ['await check((params ?? {}).id);', 'what `??` answers of them'],
  ].map(([guard = '', of = '']) => {
    const what = `\`params\`, of ${of}`;
    return { guard, header: 'params.id', of: 'params', what };
  }),
  {
    context: 'context',
    guard: 'await check(context.params.id);',
    header: 'JSON.stringify(context)',
    of: 'context',
    what: 'the context bound whole, handed to a call that only reads it',
  },
  {
    context: 'context',
    guard: 'const { id } = context.params; await check(id);',
    header: 'Object.keys(context.params)',
    of: 'context',
    what: 'its `params` handed to one',
  },
];

/** What it takes, as the analyses before it did. */
const TAKEN: readonly Row[] = [
  {
    constants: "const mode = params.mode === 'x' ? 'a' : 'b';",
    guard: 'await check(mode);',
    header: 'mode',
    what: 'a constant of text',
  },
  {
    constants: "const options = { mode: 'x' };",
    guard: "options.mode = 'y'; await check(options);",
    header: "'none'",
    what: 'an object one part alone reads',
  },
  ...[
    ['await check(params.id);', 'a member'],
    ["await check(params['id']);", 'a member by a key'],
    ["const key = 'id'; await check(params[key]);", 'a member by a key the code computes'],
    ['await check((params as Record<string, string>).title);', 'a member, of them asserted'],
    ["const { id, mode: [first] = 'x' } = params; await check(id, first);", 'a pattern of no rest'],
    ["const key: keyof typeof params = 'id'; await check(params[key]);", 'a type'],
    ["await check({ id: params.id }, [params.id], params.id + '-x');", 'a member held'],
    ['const { id } = params; const add = (to) => [...to, id]; await check(add([]));', 'a name'],
  ].map(([guard = '', of = '']) => {
    const what = `\`params\`, of ${of}`;
    return { guard, header: 'params.id', what };
  }),
  {
    context: 'context',
    guard: 'const { id } = context.params; await check(id, context.params.mode);',
    header: "context.params['id'] + context.request.headers.get('x') + String(context.request)",
    what: 'the context bound whole, of its `params` so and of its `request`',
  },
  {
    context: '{ params: { id, mode } }',
    guard: 'await check(id, mode);',
    header: 'id + mode',
    what: 'names the context’s pattern takes of them',
  },
];

/**
 * What it takes of `params`, and the analyses before it refused: a write into a param's value as into
 * a list — it is text, and the source throws there as its parts do — and what writes into none: a copy
 * of one changed, a name of one given another value.
 */
const LOOSER: readonly string[] = [
  "params.id.push('x');",
  "const { id } = params; id.push('x');",
  "params.id[0] = 'x';",
  'await check([...params.id].reverse());',
  'let id = params.id; id = id.trim(); await check(id);',
];

/**
 * What the rule takes of what is done to a param's value, as of a list, wherever the value is held: a
 * param under a route middleware is text, as the compile refuses every route of a catch-all under one,
 * whose param is a list (`plain-routes.ts`), and the authority hands a root's params as text alone
 * (`paramsOfProps`). So each write here throws, in the source as in each part, or writes a wrapper
 * of the text, never the param; and handed on, text is a copy.
 */
const TEXT: readonly Row[] = [
  ...[
    ['params.id.sort();', 'a changing method of it called'],
    ['params.id.length = 0;', 'its length written'],
    ['delete params.id[0];', 'its character deleted'],
    ["Object.assign(params.id, ['x']);", 'it handed to what writes it'],
  ].map(([guard = '', what = '']) => ({ guard, header: 'params.id', what })),
  {
    guard: "const { id } = await params; id.push('x');",
    header: 'params.id',
    what: 'a name a pattern takes of it past an `await`, a list’s method called',
  },
  {
    constants: 'const { id } = params;',
    guard: "id.push('x');",
    header: 'id',
    what: 'a constant both parts read of it, a list’s method called',
  },
  {
    constants: 'const decision = { id: params.id };',
    guard: "decision.id.push('x');",
    header: 'decision.id',
    what: 'a member of an object both parts read that holds it',
  },
];

/** The constants of an object of primitives both parts read a member at a time (`MEMBERS`). */
const DECISION = "const decision = { id: params.id, mode: 'x' };";

/** The constant of a list of primitives both parts read so. */
const ROLES = "const roles = ['a', 'b'];";

/** The constant of a table of text both parts read by a param. */
const TITLES = "const titles = { a: 'A', b: 'B' };";

/**
 * What the rule takes, which it refused before: `params` read
 * past an `await`, as a page of Next.js reads its own; and an object or a list of primitives alone,
 * as the literal writes it, read a member at a time — by its name, by a pattern of no rest, by a
 * list's method that changes nothing, answers an element of it or none of it, and hands it to no
 * function it is given — or taken apart where it is written.
 */
const MEMBERS: readonly Row[] = [
  {
    guard: 'const { id } = await params; await check(id);',
    header: 'params.id',
    what: '`params` taken apart past an `await`',
  },
  {
    guard: 'await check((await params).id, (await params)[`mode`]);',
    header: 'params.id',
    what: 'a member of `params` read past one',
  },
  {
    context: 'context',
    guard: 'const { id } = await context.params; await check(id, (await context.params).mode);',
    header: 'context.params.id',
    what: 'the `params` of the context bound whole, past one',
  },
  {
    constants: DECISION,
    guard: 'await check(decision.id);',
    header: "decision.id + decision['mode']",
    what: 'an object of primitives, by its members',
  },
  {
    constants: DECISION,
    guard: 'const { id } = decision; await check(id, (await decision).mode);',
    header: 'decision.mode',
    what: 'one by a pattern of no rest, and past an `await`',
  },
  {
    constants: "const options = { mode: 'x' };",
    guard: 'await check(options.mode);',
    header: 'options.mode',
    what: 'an object of a constant, only read',
  },
  {
    constants: "const options = { mode: 'x' } as const;",
    guard: 'await check(options.mode);',
    header: 'options.mode',
    what: 'one declared immutable',
  },
  {
    constants: "const options = params.mode === 'x' ? { mode: 'a' } : { mode: 'b' };",
    guard: 'await check(options.mode);',
    header: 'options.mode',
    what: 'either of two objects a condition makes',
  },
  {
    constants: 'const list = params.items ?? [];',
    guard: 'await check(list.length, list[0]);',
    header: 'list.length',
    what: 'a list `??` makes where there is no param',
  },
  {
    constants: [
      'const { projectId } = context.params;',
      `const tag = \`board:\${projectId}\`;`,
      "const labels = { [tag]: projectId.length > 0 ? 'some' : 'none', kind: 'board' };",
    ].join(' '),
    context: 'context',
    guard: 'await check(labels[tag] === undefined ? tag : projectId);',
    header: 'labels.kind',
    what: 'a table of labels by a key it computes, `compiler-middleware.test.ts`’s',
  },
  {
    constants: TITLES,
    guard: "await check(titles[params.mode] ?? 'none');",
    header: "titles[params.mode] ?? 'none'",
    what: 'a table by a param, what it answers handed to a call',
  },
  {
    constants: ROLES,
    guard: "await check(roles.includes(params.id) && roles.indexOf('a') > 0);",
    header: "roles.join(',') + roles.length",
    what: 'a list of text, by methods that only read it',
  },
  {
    constants: ROLES,
    guard: 'await check(roles.at(-1), roles[0]);',
    header: 'roles.length',
    what: 'an element of it',
  },
  {
    constants: ROLES,
    guard: 'await check(roles.some((role) => role === params.id));',
    header: 'roles.length',
    what: 'one by a method handed an arrow that reads no list',
  },
  {
    constants: ROLES,
    guard: 'await check(roles.some((role) => role === params.id));',
    header: 'roles.findIndex((role) => role === params.id)',
    what: 'one by such a method in each part',
  },
  {
    constants: 'const [first, second = first] = [params.id];',
    guard: 'await check(second);',
    header: 'first + second',
    what: 'a list of text a pattern takes apart where it is written',
  },
  {
    constants: 'const [first] = [params.id];',
    guard: 'await check(first);',
    header: 'first',
    what: 'a list a pattern takes text of',
  },
];

/**
 * What stays refused beside each form `MEMBERS` takes, where the copies the two parts hold would
 * differ, or may: a write, a hand-out, another name, a method that changes a list or answers it, a
 * function that may be handed the list, what a literal holds of another object or list, and
 * `params` read past an `await` otherwise than a member at a time.
 */
const NEAR: readonly (Row & { readonly of: string })[] = [
  ...[
    ["(await params).id = 'x';", 'a member of it written past an `await`'],
    ['await check(await params);', 'it handed on past one'],
    ['const all = await params; await check(all.id);', 'another name of it past one'],
    ['const { id, ...rest } = await params; await check(id, rest.mode);', 'a rest past one'],
    ["(params ?? {}).mode = 'x';", 'a member written of what `??` answers'],
    ["const [all] = [params]; all.mode = 'x';", 'a member written of it in a list'],
    ["params.valueOf().mode = 'x';", 'a member written of what `valueOf()` answers'],
  ].map(([guard = '', of = '']) => {
    const what = `\`params\`, ${of}`;
    return { guard, header: 'params.id', of: 'params', what };
  }),
  {
    // A write past an `await`, which the analyses before it missed, as of `params` read alone (the
    // first row).
    constants: 'const { id } = await params;',
    guard: "(await params).id = 'x'; await check(id);",
    header: 'id',
    of: 'params',
    what: '`params`, a member written past an `await`, beside a constant both read of them',
  },
  {
    // The same miss where it harms: the host writes first, so the guard checks another id than the
    // source's (`compiler-middleware.test.ts` runs both).
    constants:
      "const tag = ((await params).id = request.headers.get('x') ?? ''); const { id } = await params;",
    context: '{ params, request }',
    guard: 'await check(id);',
    header: 'tag + id',
    of: 'params',
    what: '`params`, a member the host writes past an `await`, ahead of such a constant',
  },
  {
    constants: 'const v = { in: { n: 0 } }.in;',
    guard: 'v.n = 1;',
    header: 'v.n',
    of: 'const v = { in: { n: 0 } }.in;',
    what: 'an object read off one written there, written',
  },
  ...[
    ["decision.id = 'x';", 'a member written'],
    ['delete (decision as { id?: string }).id;', 'one deleted'],
    ['await check(decision);', 'it handed to a call'],
    ['await check({ ...decision });', 'it spread'],
    ['const alias = decision; await check(alias.id);', 'another name of it'],
    ["const alias = decision; alias.id = 'x';", 'a member of another name written'],
    ["decision.valueOf().id = 'x';", 'a member written of what its method answers'],
    ["await check(decision.hasOwnProperty('id'));", 'a method of it called'],
  ].map(([guard = '', of = '']) => {
    const what = `an object of primitives, ${of}`;
    return { constants: DECISION, guard, header: 'decision.id', of: DECISION, what };
  }),
  {
    constants: DECISION,
    guard: 'await check(decision.id);',
    header: 'JSON.stringify(decision)',
    of: DECISION,
    what: 'an object of primitives, handed to `JSON.stringify`',
  },
  ...[
    ["roles.push('c');", 'a method that changes it'],
    ['roles.length = 0;', 'its length written'],
    ["roles.valueOf().push('c');", 'a method that answers it'],
    ['roles.forEach((role, index, all) => all.push(role));', 'a function handed it'],
    ['roles.reduce((all, role, index, list) => list.push(role), 0);', 'a reduction’s'],
    ['roles.forEach((...all) => all.push(params.id));', 'a function of a rest'],
    ['roles.forEach(function () { arguments[2].push(params.id); });', 'one of `arguments`'],
    [
      'const found = roles.find(function (role) { return role === params.id; }); await check(found);',
      'a function, not an arrow, that reads none',
    ],
    ['roles.forEach(check);', 'a function of a name'],
    ["await check(roles.reduce((all, role, index) => all + role + index, ''));", 'a reduction'],
    ['await check(roles.toSorted()[0], roles.values().next().value);', 'a copy or an iterator'],
    ['await check(roles.concat`c`);', 'a method called as a tag'],
    ['for (const role of roles) await check(role);', 'a loop over it'],
    ['const [first] = roles; await check(first);', 'a pattern of a list'],
  ].map(([guard = '', of = '']) => {
    const what = `a list of text, ${of}`;
    return { constants: ROLES, guard, header: 'roles.length', of: ROLES, what };
  }),
  {
    constants: ROLES,
    guard: 'await check(roles.slice(1), roles.map((role, index) => role + index));',
    header: 'roles.filter((role) => role !== params.id).length',
    of: ROLES,
    what: 'a list of text, copied in each part',
  },
  {
    constants: 'const decision = { inner: { n: 0 } };',
    guard: 'await check(decision.inner.n);',
    header: 'decision.inner.n',
    of: 'const decision = { inner: { n: 0 } };',
    what: 'an object of an object, only read',
  },
  {
    constants: 'const items = [{ n: 0 }];',
    guard: 'await check(items[0].n);',
    header: 'items.length',
    of: 'const items = [{ n: 0 }];',
    what: 'a list of an object, only read',
  },
  {
    constants: 'const inner = { n: 0 }; const decision = { inner };',
    guard: 'decision.inner.n = 1;',
    header: 'decision.inner.n',
    of: 'const inner = { n: 0 };',
    what: 'an object of primitives that holds another constant’s',
  },
  {
    constants: 'const decision = { all: params };',
    guard: "decision.all.id = 'x';",
    header: 'decision.all.id',
    of: 'params',
    what: 'an object of primitives that holds `params`',
  },
  {
    constants: 'const [first] = [{ n: 0 }];',
    guard: 'first.n = 1;',
    header: 'first.n',
    of: 'const [first] = [{ n: 0 }];',
    what: 'a list of an object a pattern takes apart where it is written',
  },
];

/** What each refusal of the rule's says: one line of what it found, of what each part holds, and what to do. */
const holding = (names: string): string =>
  `A constant both the guard and the host read (${names}) may hold an object or a list of more than primitives, or one its pattern makes: each part holds a copy of its own, so what one writes into it the other does not see. Declare a constant of each primitive it holds, or keep it in the part that reads it.`;

/** Of `decision`, an object of primitives, read otherwise than a member at a time, at `at`. */
const readWhole = (at: string): string =>
  `A constant both the guard and the host read (\`decision\`) holds an object or a list, read otherwise than a member at a time (\`${at}\`): each part holds a copy of its own, so what one writes into it the other does not see. Read it a member at a time, declare a constant of each primitive it holds, or keep it in the part that reads it.`;

/** What a refusal of a list read otherwise than a member at a time says to do. */
const LIST_READ =
  "Read it a member at a time — its length, an element, or a method of the language's that answers an element of it or none, `includes(…)`, `at(…)`, `some((each, index) => …)`, given no function but an arrow of the element and its index written there — or keep it in the part that reads it.";

/** Of `roles`, a list of primitives, read otherwise than a member at a time, at `at`. */
const listReadWhole = (at: string): string =>
  `A constant both the guard and the host read (\`roles\`) holds a list, read otherwise than a member at a time (\`${at}\`): each part holds a copy of its own, so what one writes into it the other does not see. ${LIST_READ}`;

/** Of `names`, read off an object or a list written where it is read, `off`. */
const readOff = (names: string, off: string): string =>
  `A constant both the guard and the host read (${names}) is read off an object or a list written where it is read (\`${off}\`): each part makes one of its own, so what one writes into it the other does not see. Declare the object or the list as a constant of its own, \`const LABELS = { … }\`, and read that a member at a time, \`LABELS[key]\`.`;

/** Of a name a default of the context's pattern binds, `name`. */
const defaultBound = (name: string): string =>
  `\`${name}\`, which both the guard and the host bind of the context's pattern, may hold an object or a list a default there makes: each part binds one of its own, so what one writes into it the other does not see. Read it on one side alone, or give the default text alone.`;

/** The refusal of each form, in the rule's words (`rule`), as a compile answers. */
const WORDS: readonly (Row & { readonly rule: string })[] = [
  {
    constants: 'const decision = { inner: { n: 0 } };',
    guard: 'await check(decision.inner.n);',
    header: 'decision.inner.n',
    rule: holding('`decision`'),
    what: 'a constant that holds an object',
  },
  {
    constants: "const { tags = [] } = params, mode = 'x';",
    guard: 'await check(tags.length, mode);',
    header: 'tags.length + mode',
    rule: holding('`tags`'),
    what: 'one a pattern’s default makes',
  },
  {
    constants: DECISION,
    guard: 'await check(JSON.stringify(decision));',
    header: 'decision.id',
    rule: readWhole('await check(JSON.stringify(decision))'),
    what: 'an object of primitives handed whole',
  },
  {
    constants: DECISION,
    guard: "decision.id = 'x';",
    header: 'decision.id',
    rule: readWhole("decision.id = 'x'"),
    what: 'one written',
  },
  {
    guard: 'await check(params);',
    header: 'params.id',
    rule: '`params`, an object the context hands both the guard and the host, is read otherwise than a member at a time (`await check(params)`): each part is handed one of its own, so what one writes into it the other does not see. Read it a member at a time, `params.key` or `const { key } = params`, or on one side alone.',
    what: '`params` handed on',
  },
  {
    constants: 'const all = JSON.stringify(context);',
    context: 'context',
    guard: 'await check(context.params.id);',
    header: 'all',
    rule: '`context`, the context both the guard and the host are handed, is read otherwise than for its `request` or a member of its `params` (`const all = JSON.stringify(context)`): each part is handed one of its own, so what one writes into it the other does not see. Read its `params` a member at a time, and its `request` where the host runs alone.',
    what: 'the context bound whole, handed on',
  },
  {
    context: '{ params: { tags = [] } }',
    guard: 'await check(tags.length);',
    header: 'tags.length',
    rule: defaultBound('tags'),
    what: 'a default of the context’s pattern',
  },
  {
    context: '{ params: { a: [x] = [] } }',
    guard: 'await check(x);',
    header: 'x',
    rule: defaultBound('x'),
    what: 'a name under a default of the context’s pattern',
  },
  {
    constants: "const label = { x: 'X', y: 'Y' }[params.mode];",
    guard: 'await check(label);',
    header: 'label',
    rule: readOff('`label`', "{ x: 'X', y: 'Y' }[params.mode]"),
    what: 'text read off a table written there',
  },
  {
    constants: 'const v = { in: { n: 0 } }.in;',
    guard: 'await check(v.n);',
    header: 'v.n',
    rule: readOff('`v`', '{ in: { n: 0 } }.in'),
    what: 'an object read off one written there',
  },
  {
    constants: ROLES,
    guard: 'roles.forEach(check);',
    header: 'roles.length',
    rule: listReadWhole('roles.forEach(check)'),
    what: 'a list handed a function of a name',
  },
  {
    constants: ROLES,
    guard: 'await check(roles.slice(1));',
    header: 'roles.length',
    rule: listReadWhole('await check(roles.slice(1))'),
    what: 'a list copied',
  },
  {
    constants: DECISION,
    guard: 'await check(\n    params.id,\n    JSON.stringify(decision),\n  );',
    header: 'decision.id',
    rule: readWhole('JSON.stringify(decision)'),
    what: 'one read in a statement of several lines',
  },
  {
    constants: 'const { id, tags = [] } = params;',
    guard: 'await check(id, tags.length);',
    header: 'id + tags.length',
    rule: holding('`tags`'),
    what: 'a pattern of text and of a default list',
  },
  {
    context: '{ params: { slug: [first, ...tail] } }',
    guard: "tail[0] = 'X'; await check(first);",
    header: "tail.join('')",
    rule: `\`tail\`, which both the guard and the host bind of a rest of the context's pattern, a list each makes, is read otherwise than a member at a time (\`tail[0] = 'X'; await check(first)\`): each part binds one of its own, so what one writes into it the other does not see. ${LIST_READ}`,
    what: 'a rest of the context’s pattern written',
  },
];

/**
 * A name a rest of the context's pattern binds — `tail` of `[first, ...tail]`, a list of the text
 * each part makes anew; `r` of `[{ ...r }]`, an object — which no literal both parts read may hold,
 * and both may read a member at a time, as a list of primitives. Each with
 * what it refuses (`of`; none where it takes it).
 */
const RESTS: readonly (Row & { readonly of?: string })[] = [
  {
    constants: 'const decision = { tail };',
    context: '{ params: { slug: [first, ...tail] } }',
    guard: "decision.tail[0] = 'X'; await check(first);",
    header: "decision.tail.join('')",
    of: 'const decision = { tail };',
    what: 'a rest held by an object both read, written',
  },
  {
    constants: 'const decision = { r };',
    context: '{ params: { slug: [{ ...r }] } }',
    guard: 'decision.r.x = 1; await check();',
    header: 'String(decision.r.x)',
    of: 'const decision = { r };',
    what: 'an object rest within a list’s pattern, held so',
  },
  {
    constants: 'const list = tail;',
    context: '{ params: { slug: [first, ...tail] } }',
    guard: "list[0] = 'X'; await check(first);",
    header: "list.join('')",
    of: 'const list = tail;',
    what: 'a rest given another name, written',
  },
  {
    context: '{ params: { slug: [first, ...tail] } }',
    guard: "tail[0] = 'X'; await check(first);",
    header: "tail.join('')",
    of: 'tail',
    what: 'a rest written',
  },
  // A list's pattern is written whole into each part, its rest too, which one part alone may write
  // where the other reads none of it.
  ...[
    ["tail[0] = 'X'; await check(tail.join(''));", 'first', 'the guard alone reads and writes'],
    ["tail.push('X'); await check(first, tail);", 'first', 'the guard alone changes and hands on'],
    ['await check(first);', "tail.reverse().join('')", 'the host alone changes'],
  ].map(([guard = '', header = '', what = '']) => {
    const context = '{ params: { slug: [first, ...tail] } }';
    return { context, guard, header, what: `a rest ${what}` };
  }),
  {
    context: '{ params: { slug: [first, ...tail], extra = tail } }',
    guard: "tail[0] = 'X'; await check(first);",
    header: "extra.join('')",
    of: 'tail',
    what: 'a rest the guard writes, and the host reads by a default of it',
  },
  {
    context: '{ params: { slug: [first, ...tail] } }',
    guard: 'await check(tail.length, tail[0], tail.includes(first));',
    header: "tail.join('')",
    what: 'a rest read a member at a time',
  },
  {
    constants: 'const decision = { first };',
    context: '{ params: { slug: [first, ...tail] } }',
    guard: 'await check(decision.first);',
    header: 'decision.first',
    what: 'a name beside a rest, held by an object both read',
  },
  {
    constants: 'const decision = { id };',
    context: '{ params: { id } }',
    guard: 'await check(decision.id);',
    header: 'decision.id',
    what: 'a param of text held by an object both read',
  },
];

/** Why the split refuses a constant both parts read, each computing it: its own check, whoever answers. */
const TWICE = 'would be computed by each of them';

/** What a compile that refuses nothing is said to answer, beside a refusal's reason. */
const TAKEN_AS = '(taken)';

/**
 * A constant both parts read of the params awaited, which the split's own check takes as of the
 * params (`checkComputedOnce`): taken apart by a pattern of no
 * rest, or a member read off it — of `params`, of the `params` of the context bound whole, of a name
 * the pattern gives them; and what it does not: the params awaited whole, a rest, an `await` of
 * anything else, of another name of them. Each with what a compile refuses it of (none where it is
 * taken).
 */
const AWAITED: readonly (Row & {
  readonly by: string;
  readonly rule?: string;
})[] = [
  ...[
    ['const { id } = await params;', '{ params }'],
    ['const id = (await params).id;', '{ params }'],
    ['const id = (await params)[`id`];', '{ params }'],
    ['const { id } = await context.params;', 'context'],
    ['const id = (await context.params).id;', 'context'],
    ['const { id } = await p;', '{ params: p }'],
  ].map(([constants = '', context = '']) => {
    const what = `\`${constants}\``;
    return { by: 'taken', constants, context, guard: 'await check(id);', header: 'id', what };
  }),
  {
    by: 'taken',
    constants: "const { id } = await params, tag = id + '-x';",
    guard: 'await check(tag);',
    header: 'tag + id',
    what: 'a constant of a name it gives',
  },
  ...[
    ['const all = await params;', 'all.id', 'the params awaited whole'],
    ['const id = await params.id;', 'id', 'an `await` of a param'],
    ['const id = await Promise.resolve(params.id);', 'id', 'one of a call'],
    ['const p = params; const { id } = await p;', 'id', 'one of another name of them'],
  ].map(([constants = '', read = '', what = '']) => {
    const guard = `await check(${read});`;
    const by = 'the split refuses it';
    return { by, constants, guard, header: read, rule: TWICE, what };
  }),
  {
    by: 'the split refuses it, after the rule',
    constants: 'const { id, ...rest } = await params;',
    guard: 'await check(id, rest.mode);',
    header: 'id',
    rule: 'A constant both the guard and the host read (`rest`) may hold an object or a list',
    what: 'a rest of the params awaited',
  },
  // What a rest makes of a param so read is a list, or an object, of each part's own: the analyses
  // before it traced a write of it from `params` read without an `await` alone (found in review).
  ...[
    ['const { id: [first, ...tail] } = await params;', 'tail', 'a rest within a param awaited'],
    ['const { id: { ...tail } } = await params;', 'tail', 'an object’s rest within one'],
    ['const [first, ...tail] = (await params).id;', 'tail', 'a rest of a member of them awaited'],
    [
      'const { id } = await params; const [first, ...tail] = id;',
      'tail',
      'a rest of a name so given',
    ],
    ['const { id } = await params, [first, ...tail] = id;', 'tail', 'one of the same statement'],
    [
      "const { id } = await params; const key = id + '-x'; const [first, ...tail] = key;",
      'tail',
      'one of a constant of such a name',
    ],
    [
      'const { id } = await params; const { a: [...tail] = id } = params;',
      'tail',
      'a rest of a pattern whose default is such a name',
    ],
    [
      'const { id: [[...tail]] } = await context.params;',
      'tail',
      'one deeper, of the context whole',
    ],
  ].map(([constants = '', read = '', what = '']) => {
    const context = constants.includes('context.') ? 'context' : '{ params }';
    const by = 'the split refuses it, after the rule';
    const guard = `${read}[0] = 'X'; await check(${read}[0]);`;
    const rule = `(\`${read}\`) may hold an object or a list`;
    return { by, constants, context, guard, header: `${read}[0]`, rule, what };
  }),
  ...[
    ['const { id: [first, second] } = await params;', 'second', 'a list’s pattern of no rest'],
    ['const { id: { length } } = await params;', 'length', 'an object’s pattern of no rest'],
    ['const { id } = await params; const [first] = id;', 'first', 'a list’s of a name so given'],
    ["const { id = 'none' } = await params;", 'id', 'a default of text'],
  ].map(([constants = '', read = '', what = '']) => {
    const guard = `await check(${read});`;
    return { by: 'taken', constants, guard, header: read, what };
  }),
];

const REPOSITORY = fileURLToPath(new URL('../../../', import.meta.url));

/** The `app` directory of each application of this repository, but a variant's (`VARIANTS`). */
const APPLICATIONS = [
  'fixtures/next-project-todo/src/app',
  'fixtures/next-reactive-d1/src/app',
  'fixtures/next-reactive-drizzle/src/app',
  'fixtures/next-reactive-state/app',
] as const;

/** The variants of the project fixture, each with the sources it changes. */
const VARIANTS = 'fixtures/next-project-todo/variants';

/** The route middleware in each of `apps`, `app` directories, each by its path in the repository. */
async function middlewareIn(apps: readonly string[]): Promise<readonly string[]> {
  const found = apps.map(async (app) => {
    const files = await readdir(path.join(REPOSITORY, app), { recursive: true });
    return files
      .filter((file) => path.basename(file) === 'middleware.ts')
      .map((file) => path.join(app, file));
  });
  return (await Promise.all(found)).flat();
}

/** What the rule refuses a middleware of, first: a constant, by its code, or a name of the context. */
interface Refused {
  of: string | undefined;
}

/** What answers a split that nothing is written of, `refused` told what the rule refuses it of. */
function answering(refused: Refused): Readings['middleware'] {
  return {
    writtenConstant: (constants, readByBoth) => {
      const written = closedMiddleware.writtenConstant(constants, readByBoth);
      refused.of ??= written?.constant.statement.getText();
    },
    writtenOf: (name) => {
      const why = closedMiddleware.writtenOf(name);
      refused.of ??= why === undefined ? undefined : name.text;
    },
  };
}

/** The middleware `row` writes. */
function sourceOf({ constants = '', context = '{ params }', guard = '', header }: Row): string {
  return [
    "import { check } from '@/checks';",
    `export default async function middleware(${context}, next) {`,
    `  ${constants}`,
    '  await check();',
    `  ${guard}`,
    '  const response = await next();',
    `  response.headers.set('X-Read', String(${header}));`,
    '  return response;',
    '}',
  ].join('\n');
}

describe('the closed rule of what both parts of a route middleware bind', () => {
  let api: API;
  let src: string;

  beforeAll(async () => {
    api = openTypeScript();
    const prefix = path.join(os.tmpdir(), 'reactive-state-closed-middleware-');
    const root = await realpath(await mkdtemp(prefix));
    src = path.join(root, 'src');
    await mkdir(path.join(src, 'app'), { recursive: true });
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    );
    await writeFile(
      path.join(src, 'checks.ts'),
      "import 'server-only';\nexport const check = async (...read: unknown[]) => read;\n",
    );
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await rm(path.dirname(src), { force: true, recursive: true });
  });

  /** What the rule refuses the middleware at `file` of, of the sources in `srcDir`; none taken. */
  function refusedAt(file: string, srcDir: string): string | undefined {
    const refused: Refused = { of: undefined };
    const middleware = answering(refused);
    using modules = new Modules(api, srcDir, undefined, {
      ...defaultReadings(),
      middleware,
    });
    const id = path.relative(path.join(srcDir, 'app'), path.dirname(file));
    readMiddleware({ file, id, modules });
    return refused.of;
  }

  /** Why the split of `row`'s middleware is refused, as a compile answers; none taken. */
  async function reasonOf(row: Row): Promise<string | undefined> {
    const file = path.join(src, 'app', 'middleware.ts');
    await writeFile(file, sourceOf(row));
    using modules = new Modules(api, src);
    try {
      readMiddleware({ file, id: '', modules });
    } catch (error) {
      if (error instanceof ReactiveCompileError) {
        return error.reason;
      }
      throw error;
    }
    return undefined;
  }

  /** What the rule refuses `row`'s middleware of; none taken. */
  async function refusedOf(row: Row): Promise<string | undefined> {
    const file = path.join(src, 'app', 'middleware.ts');
    await writeFile(file, sourceOf(row));
    return refusedAt(file, src);
  }

  it.each(WRITTEN)('refuses $what', async (row) => {
    await expect(refusedOf(row)).resolves.toBe(row.of);
  });

  it.each(STRICTER)('refuses, where the analyses took it, $what', async (row) => {
    await expect(refusedOf(row)).resolves.toBe(row.of);
  });

  it.each(TAKEN)('takes $what', async (row) => {
    await expect(refusedOf(row)).resolves.toBeUndefined();
  });

  it.each(MEMBERS)('takes, by its members, $what', async (row) => {
    await expect(refusedOf(row)).resolves.toBeUndefined();
  });

  it.each(NEAR)('refuses, beside what it takes by members, $what', async (row) => {
    await expect(refusedOf(row)).resolves.toBe(row.of);
  });

  it.each(WORDS)('words its refusal of $what as it finds it', async (row) => {
    await expect(reasonOf(row)).resolves.toBe(row.rule);
  });

  it.each(RESTS)('answers of $what', async (row) => {
    await expect(refusedOf(row)).resolves.toBe(row.of);
  });

  it.each(TEXT)('takes what is done to a param’s value, which is text, $what', async (row) => {
    await expect(refusedOf(row)).resolves.toBeUndefined();
  });

  it.each(AWAITED)('answers of $what, read by both parts, as $by', async (row) => {
    const reason = (await reasonOf(row)) ?? TAKEN_AS;

    expect(reason).toContain(row.rule ?? TAKEN_AS);
  });

  it.each(LOOSER)('takes, where the analyses refused it, `%s`', async (guard) => {
    const refused = await refusedOf({ guard, header: 'params.id', what: guard });

    expect(refused).toBeUndefined();
  });

  it.each([
    ['{ params }', '(<any>params.id) = id.toLowerCase();'],
    ['{ params }', 'for ((<any>params.id) of [id]) void 0;'],
    ['context', 'delete (<any>context.params.id);'],
  ])('reads a write through an assertion in angle brackets, `%s`: `%s`', (context, write) => {
    const text = `function middleware(${context}, next) { const id = 'ID'; ${write} }`;
    using parsed = api.createSourceFile('middleware.ts', text);
    const [declared] = parsed.sourceFile.statements;
    const parameter =
      declared !== undefined && isFunctionDeclaration(declared)
        ? declared.parameters[0]
        : undefined;
    const [name] = parameter === undefined ? [] : bindingIdentifiers(parameter.name);

    expect(name === undefined ? undefined : closedMiddleware.writtenOf(name)).toContain(
      'is read otherwise than',
    );
  });

  it('refuses no route middleware of this repository', async () => {
    const variants = await readdir(path.join(REPOSITORY, VARIANTS));
    const apps = [
      ...APPLICATIONS,
      ...variants
        .map((variant) => path.join(VARIANTS, variant, 'src', 'app'))
        .filter((app) => existsSync(path.join(REPOSITORY, app))),
    ];
    const files = await middlewareIn(apps);
    const refused = files.filter((file) => {
      const [srcDir = ''] = file.split(`${path.sep}app${path.sep}`, 1);
      return refusedAt(path.join(REPOSITORY, file), path.join(REPOSITORY, srcDir)) !== undefined;
    });

    expect(files).not.toHaveLength(0);
    expect(refused).toStrictEqual([]);
  });
});
