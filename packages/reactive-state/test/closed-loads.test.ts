import { isCallExpression, type Node } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { browserOnlyIn } from '../src/compiler/browser-only.ts';
import { requiredOf } from '../src/compiler/imported-modules.ts';
import { anyLoadIn, callsRequire, heldRequireIn } from '../src/compiler/load-specifiers.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * What the compile reads of CommonJS's `require` (`load-specifiers.ts`), a row a form: a call of it
 * where it stands loads what its first argument names (`callsRequire`, `requiredOf`); any other read
 * of it but one that loads nothing, `typeof require`, may load any module, and is found as that alone
 * (`heldRequireIn`); and a
 * name the code declares is none of it. What a route makes of such a read is
 * `closed-kept-modules.test.ts`'s, and what a route middleware's check does, of
 * `compiler-guarded-computed-loads.test.ts` and `middleware-require-calls.test.ts`.
 */

/** What a row says, its code, what it loads, and the code of the read that may load any module. */
type Row = readonly [string, string, readonly string[], string | undefined];

const ROWS: readonly Row[] = [
  ['a call', "const x = require('./x');", ['./x'], undefined],
  [
    'a call past what wraps it',
    "((require as any)!)('./x'); (<any>require)('./y');",
    ['./x', './y'],
    undefined,
  ],
  ['a call past a comma', "(0, require)('./x');", ['./x'], undefined],
  [
    'a call as a member of the global object',
    "globalThis.require('./x'); global['require']('./y');",
    ['./x', './y'],
    undefined,
  ],
  ['a call that may be none', "require?.('./x');", ['./x'], undefined],
  [
    'a call of a specifier within what wraps it',
    "require(('./x' as string)); require(`./y`);",
    ['./x', './y'],
    undefined,
  ],
  [
    'a call of a name the code computes',
    "require(name); require('./' + name); require(...names);",
    [],
    undefined,
  ],
  [
    'a call of one the code declares as a type alone',
    "declare const require: (id: string) => any;\nrequire('./x');",
    ['./x'],
    undefined,
  ],
  [
    'a test of what it is',
    "if (typeof require === 'function') { run(typeof (require)); }",
    [],
    undefined,
  ],
  ['its type', 'let load: typeof require; type Load = typeof require;', [], undefined],
  ['an import by it', "import x = require('./x');", [], undefined],
  ['another name of it', "const load = require;\nload('./x');", [], 'require'],
  ['its `call`', "require.call(null, './x');", [], 'require'],
  ['its `apply`', "require.apply(null, ['./x']);", [], 'require'],
  ['its `bind`', "require.bind(null)('./x');", [], 'require'],
  ['it handed on', "Reflect.apply(require, null, ['./x']);", [], 'require'],
  ['either of two', "(flag ? require : other)('./x');", [], 'require'],
  ['the path its `resolve` answers', "const at = require.resolve('./x');", [], undefined],
  [
    'a call of it on that path, as of any name the code computes',
    "require(require.resolve('./x'));",
    [],
    undefined,
  ],
  ['its `resolve`, held', 'const { resolve } = require; run(require.resolve);', [], 'require'],
  [
    'a test of the program’s first module',
    'if (require.main === module) { run(); } if (module !== (require.main)) { run(); }',
    [],
    undefined,
  ],
  ['what its `main` loads', "require.main.require('./x');", [], 'require'],
  ['its `cache`', "delete require.cache[require.resolve('./x')];", [], 'require'],
  ['the module’s own, called', "module.require('./x');", ['./x'], undefined],
  ['the module’s own, held', 'const load = module.require;', [], 'module.require'],
  [
    'the module’s own, by a pattern, a known limit',
    'const { require: load } = module;',
    [],
    undefined,
  ],
  ['its `context`', "require.context('./', true);", [], 'require'],
  [
    'a member of the global object, held',
    'const load = globalThis.require;',
    [],
    'globalThis.require',
  ],
  ['an object that holds it', 'run({ require });', [], 'require'],
  ['a comma’s operand that is not its answer', '(require, other)(1);', [], 'require'],
  [
    'a function the code declares',
    "function require(id: string) { return id; }\nconst load = require;\nrequire.call(null, './x');\nrequire('./x');",
    [],
    undefined,
  ],
  [
    'what `createRequire` answers, a known limit',
    "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nconst load = require;\nrequire('./x');",
    [],
    undefined,
  ],
  ['a parameter', "export const run = (require: any) => require.call(null, './x');", [], undefined],
  [
    'a member of another value, and a name that is none',
    "loader.require('./x'); const { require: load } = loader; run({ require: 1 });",
    [],
    undefined,
  ],
];

/** What a row says, its code, and the code by which it may load any script; none where it may not. */
type AnyRow = readonly [string, string, string | undefined];

const ANY: readonly AnyRow[] = [
  ['a name the code computes', 'import(name);', 'import(name)'],
  [
    'a template',
    ['import(`@/handlers/$', '{kind}`);'].join(''),
    ['import(`@/handlers/$', '{kind}`)'].join(''),
  ],
  ['a sum', "import('./handlers/' + kind);", "import('./handlers/' + kind)"],
  [
    'a script’s extension',
    ['import(`./handlers/$', '{kind}.ts`);'].join(''),
    ['import(`./handlers/$', '{kind}.ts`)'].join(''),
  ],
  [
    'an ending that is no extension of a file’s, as the script’s own is left out',
    ['import(`./handlers/$', '{kind}.handler`);'].join(''),
    ['import(`./handlers/$', '{kind}.handler`)'].join(''),
  ],
  [
    'a version',
    "import('./migrations/v' + major + '.0');",
    "import('./migrations/v' + major + '.0')",
  ],
  [
    'a post’s extension, which holds code',
    ['import(`@/content/$', '{slug}.mdx`);'].join(''),
    ['import(`@/content/$', '{slug}.mdx`)'].join(''),
  ],
  [
    'a document’s extension in a query, of a script',
    ['import(`./handlers/$', '{kind}.ts?as=.json`);'].join(''),
    ['import(`./handlers/$', '{kind}.ts?as=.json`)'].join(''),
  ],
  [
    'webpack’s context of a directory, whatever its name ends in',
    "import.meta.webpackContext('./messages.json', { regExp: /ts$/u });",
    'import.meta.webpackContext',
  ],
  ['`require` of a computed name', 'require(name);', 'require(name)'],
  ['a held `require`', 'const load = require;', 'require'],
  ['the modules a pattern matches', "import.meta.glob('./handlers/*.ts');", 'import.meta.glob'],
  [
    'patterns, one of them of scripts',
    "import.meta.glob(['./a/*.json', './b/*']);",
    'import.meta.glob',
  ],
  ['a glob held', 'const { glob } = import.meta; run(import.meta.glob);', 'import.meta.glob'],
  ['a document’s extension', ['import(`../messages/$', '{locale}.json`);'].join(''), undefined],
  [
    'it past what wraps it',
    ['import((`../messages/$', '{locale}.json` as string));'].join(''),
    undefined,
  ],
  ['it by a sum', "import('../messages/' + locale + '.json');", undefined],
  ['it by `require`', ['require(`../messages/$', '{locale}.json`);'].join(''), undefined],
  [
    'a pattern of documents',
    "import.meta.glob(['./messages/*.json', './content/*.md']);",
    undefined,
  ],
  ['a literal', "import('./a'); import(`./b`); require('./c');", undefined],
  ['another member of `import.meta`', 'run(import.meta.url, import.meta.env.MODE);', undefined],
];

describe('what may load any module the application has', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(ANY)('reads %s', (_what, source, any) => {
    using parsed = parseModule(api, 'loads.ts', source);
    const { sourceFile } = parsed;

    expect(anyLoadIn(sourceFile, () => false)?.getText(sourceFile)).toBe(any);
  });
});

describe('what the compile reads of CommonJS’s `require`', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(ROWS)('reads %s', (_what, source, loads, held) => {
    using parsed = parseModule(api, 'loads.ts', source);
    const { sourceFile } = parsed;

    expect(requiredOf(sourceFile)).toStrictEqual(loads);
    expect(heldRequireIn(sourceFile, () => false)?.getText(sourceFile)).toBe(held);
  });

  it('reads a call of `require` apart from a load by `import()`, and from any other call', () => {
    using parsed = parseModule(
      api,
      'loads.ts',
      "require(name); import('./x'); load('./x'); require;",
    );
    const calls: boolean[] = [];
    const visit = (node: Node): void => {
      if (isCallExpression(node)) {
        calls.push(callsRequire(node));
      }
      node.forEachChild(visit);
    };
    visit(parsed.sourceFile);

    expect(calls).toStrictEqual([true, false, false]);
  });

  it('finds no read of it in the code it is told to skip', () => {
    using parsed = parseModule(
      api,
      'loads.tsx',
      "'use client';\nimport { useEffect } from 'react';\nexport function P() { useEffect(() => { const load = require; load('./x'); }, []); return null; }",
    );
    const { sourceFile } = parsed;

    expect(heldRequireIn(sourceFile, () => false)).toBeDefined();
    expect(heldRequireIn(sourceFile, browserOnlyIn(sourceFile))).toBeUndefined();
  });
});
