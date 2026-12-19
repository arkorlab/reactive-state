import { afterEach, describe, expect, it } from 'vitest';

import { type Application, checkOf, cleanUp } from './support/shared-imports.ts';

/**
 * A module a file loads as it runs with CommonJS's `require('./state')` is as much a module of the
 * part that reaches the file as one it imports at the top, or loads with `import('./state')`: both
 * parts of a split middleware that reach one are refused, as they are for a static import
 * (`checkSharedImports`). A module loaded under a name the file computes — `require(name)` — stands
 * for one module the same wherever it is written. A file that reads `require` otherwise than to call
 * it — another name of it, `require.call`, `require.resolve` — may load any, and is refused in either
 * part.
 */

const STATE =
  'let count = 0;\nexport function bump(): number { return ++count; }\nexport function current(): number { return count; }\n';
const REFUSED = 'evaluated by both the guard and the envelope';
/** An envelope’s helper that imports the state. */
const STATIC =
  "import { current } from './state';\nexport function seen(): number { return current(); }\n";
const HELD = 'reads `require` otherwise than to call it, so it may load any module';

/** The helper `lib/<file>.ts`, which exports `name`, with `body` as the text of the file. */
const MIDDLEWARE = [
  "import { counted } from '@/lib/a';",
  "import { seen } from '@/lib/b';",
  'export default {};',
  '',
].join('\n');

/** The application: the middleware's guard reads `counted` of a helper, its envelope `seen` of another. */
function application(files: Record<string, string>): Application {
  return { envelope: ['seen'], files, guard: ['counted'], middleware: MIDDLEWARE };
}

/** A helper whose `name` loads `module` by `load` and calls `use` of it. */
function loading(name: string, load: string, use: string): string {
  return `export function ${name}(): number { return ${load}.${use}(); }\n`;
}

describe('the modules a split middleware loads with require', () => {
  afterEach(cleanUp);

  it.each([
    {
      id: 'a call at the top of each helper',
      files: {
        'lib/a.ts': `const state = require('./state');\n${loading('counted', 'state', 'bump')}`,
        'lib/b.ts': `const state = require('./state');\n${loading('seen', 'state', 'current')}`,
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a call in a function of each helper',
      files: {
        'lib/a.ts': loading('counted', "require('./state')", 'bump'),
        'lib/b.ts': loading('seen', "require('./state')", 'current'),
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a module the guard’s helper requires and the envelope’s imports',
      files: {
        'lib/a.ts': loading('counted', "require('./state')", 'bump'),
        'lib/b.ts':
          "import { current } from './state';\nexport function seen(): number { return current(); }\n",
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a module named by a template with no substitution',
      files: {
        'lib/a.ts': loading('counted', 'require(`./state`)', 'bump'),
        'lib/b.ts': loading('seen', 'require(`./state`)', 'current'),
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a module named by `module.require`',
      files: {
        'lib/a.ts': loading('counted', "module.require('./state')", 'bump'),
        'lib/b.ts': loading('seen', "module.require('./state')", 'current'),
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a package each helper requires',
      files: {
        'lib/a.ts': loading('counted', "require('left-pad')", 'bump'),
        'lib/b.ts': loading('seen', "require('left-pad')", 'current'),
      },
    },
    {
      id: 'a module required under a name each helper computes',
      files: {
        'lib/a.ts':
          "const name = String('./state');\nexport function counted(): number { return require(name).bump(); }\n",
        'lib/b.ts':
          "const name = String('./state');\nexport function seen(): number { return require(name).current(); }\n",
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a module required by the path `require.resolve` answers',
      files: {
        'lib/a.ts': loading('counted', "require(require.resolve('./state'))", 'bump'),
        'lib/b.ts': loading('seen', "require(require.resolve('./state'))", 'current'),
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a module each helper imports with `import state = require()`',
      files: {
        'lib/a.ts': `import state = require('./state');\n${loading('counted', 'state', 'bump')}`,
        'lib/b.ts': `import state = require('./state');\n${loading('seen', 'state', 'current')}`,
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a module the guard’s helper loads by the usual `require` of ES modules, which `createRequire` makes',
      files: {
        'lib/a.ts':
          "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport function counted(): number { return require('./state').bump(); }\n",
        'lib/b.ts':
          "import { current } from './state';\nexport function seen(): number { return current(); }\n",
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a module the envelope’s helper loads by the usual `require` of ES modules',
      files: {
        'lib/a.ts':
          "import { bump } from './state';\nexport function counted(): number { return bump(); }\n",
        'lib/b.ts':
          "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport function seen(): number { return require('./state').current(); }\n",
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a call of `require` in a file whose other function has a parameter named `require`',
      files: {
        'lib/a.ts':
          "export function unrelated(require: (name: string) => unknown): unknown { return require('x'); }\nexport function counted(): number { return require('./state').bump(); }\n",
        'lib/b.ts':
          "import { current } from './state';\nexport function seen(): number { return current(); }\n",
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a call of `module.require` in a file with a local `module`',
      files: {
        'lib/a.ts':
          "export function unrelated(): number { const module = { require: (name: string) => name }; return module.require('x').length; }\nexport function counted(): number { return module.require('./state').bump(); }\n",
        'lib/b.ts':
          "import { current } from './state';\nexport function seen(): number { return current(); }\n",
        'lib/state.ts': STATE,
      },
    },
  ])('refuses $id', ({ files }) => {
    expect(checkOf(application(files))).toContain(REFUSED);
  });

  it.each([
    {
      id: 'a module only the guard’s helper requires',
      files: {
        'lib/a.ts': loading('counted', "require('./state')", 'bump'),
        'lib/b.ts': 'export function seen(): number { return 1; }\n',
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'two helpers that require modules of their own',
      files: {
        'lib/a.ts': loading('counted', "require('./state')", 'bump'),
        'lib/b.ts': loading('seen', "require('./other')", 'current'),
        'lib/state.ts': STATE,
        'lib/other.ts': STATE,
      },
    },
    {
      id: 'a module required under a name only the guard’s helper computes',
      files: {
        'lib/a.ts':
          "const name = String('./state');\nexport function counted(): number { return require(name).bump(); }\n",
        'lib/b.ts': 'export function seen(): number { return 1; }\n',
        'lib/state.ts': STATE,
      },
    },
    {
      id: 'a method named require of another object',
      files: {
        'lib/a.ts':
          "const registry = { require: (name: string) => name };\nexport function counted(): number { return registry.require('./state').length; }\n",
        'lib/b.ts':
          "const registry = { require: (name: string) => name };\nexport function seen(): number { return registry.require('./state').length; }\n",
        'lib/state.ts': STATE,
      },
    },
  ])('takes $id', ({ files }) => {
    expect(checkOf(application(files))).toBe('taken');
  });

  it.each([
    { id: 'past a cast, of a name each computes', load: '(require as any)(name)' },
    { id: 'past a comma, of a name each computes', load: '(0, require)(name)' },
    { id: 'the module’s own past a cast', load: "(module as any).require('./state')" },
  ])('refuses a call of `require` in each part, whatever wraps it: $id', ({ load }) => {
    const files = {
      'lib/a.ts': `const name = './state';\nexport function counted(): number { return ${load}.bump(); }\n`,
      'lib/b.ts': `const name = './state';\nexport function seen(): number { return ${load}.current(); }\n`,
      'lib/state.ts': STATE,
    };

    expect(checkOf(application(files))).toContain(REFUSED);
  });

  /**
   * The refusing side, a stated limit: a `require` the file declares — a binding of
   * `createRequire(base)` with another base, a function, a parameter, an import, a local `module` —
   * is read as a load relative to the file too, as the usual `require` of ES modules and CommonJS's
   * own are, so a split that loads other modules by it may be refused. Nothing writes these forms.
   */
  it.each([
    {
      // `createRequire` with a base outside the file's directory loads from there, and is read from here.
      id: 'a binding of `createRequire` with a base in another directory',
      a: "import { createRequire } from 'node:module';\nconst require = createRequire(new URL('../plugins/package.json', import.meta.url));\nexport function counted(): number { return require('./state').bump(); }\n",
    },
    {
      // A function the file names `require` loads nothing, and is read as a load.
      id: 'a function of its own',
      a: "function require(name: string): { bump(): number } { return { bump: () => name.length }; }\nexport function counted(): number { return require('./state').bump(); }\n",
    },
    {
      // A parameter named `require` is read as a load.
      id: 'a parameter',
      a: "export function counted(require: (name: string) => { bump(): number }): number { return require('./state').bump(); }\n",
    },
    {
      // An import named `require` is read as a load.
      id: 'an import',
      a: "import require from 'some-loader';\nexport function counted(): number { return require('./state').bump(); }\n",
    },
    {
      // A `module` the file declares is read as CommonJS's.
      id: 'a `module` of its own',
      a: "const module = { require: (name: string) => ({ bump: () => name.length }) };\nexport function counted(): number { return module.require('./state').bump(); }\n",
    },
  ])('refuses, on the refusing side, a `require` the file declares of its own: $id', ({ a }) => {
    const files = {
      'lib/a.ts': a,
      'lib/b.ts':
        "import { current } from './state';\nexport function seen(): number { return current(); }\n",
      'lib/state.ts': STATE,
    };

    expect(checkOf(application(files))).toContain(REFUSED);
  });

  it.each([
    {
      id: 'another name of it, in the guard’s',
      a: "const load = require;\nexport function counted(): number { return load('./state').bump(); }\n",
    },
    {
      id: 'its `call`, in the guard’s',
      a: loading('counted', "require.call(null, './state')", 'bump'),
    },
    {
      id: 'another name of it, in the envelope’s',
      a: "import { bump } from './state';\nexport function counted(): number { return bump(); }\n",
      b: "const load = require;\nexport function seen(): number { return load('./state').current(); }\n",
    },
    {
      id: 'it as the program’s first module holds it',
      a: "const loaded = require.main.require('./other');\nexport function counted(): number { return loaded.length; }\n",
    },
    {
      id: 'another name of it, in a module the guard’s helper imports',
      a: "import { bump } from './deep';\nexport function counted(): number { return bump(); }\n",
    },
  ])(
    'refuses a module that reads `require` otherwise than to call it: $id',
    ({ a, b = STATIC }) => {
      const files = {
        'lib/a.ts': a,
        'lib/b.ts': b,
        'lib/deep.ts':
          "const load = require;\nexport function bump(): number { return load('./state').bump(); }\n",
        'lib/state.ts': STATE,
      };

      expect(checkOf(application(files))).toContain(REFUSED);
      expect(checkOf(application(files))).toContain(HELD);
    },
  );

  it.each([
    {
      id: 'a test of what `require` is, and its type',
      a: "let load: typeof require | undefined;\nexport function counted(): number { return typeof require === 'function' && load === undefined ? 1 : 0; }\n",
    },
    {
      id: 'another name of a `require` the file declares',
      a: 'const require = (name: string) => name.length;\nconst load = require;\nexport function counted(): number { return load("x"); }\n',
    },
    {
      id: 'a path `require.resolve` answers, as nothing is loaded by it',
      a: "const path = require.resolve('./other');\nexport function counted(): number { return path.length; }\n",
    },
    {
      id: 'a test of the program’s first module',
      a: 'if (require.main === module) void 0;\nexport function counted(): number { return 1; }\n',
    },
  ])('takes $id', ({ a }) => {
    const files = {
      'lib/a.ts': a,
      'lib/b.ts':
        "import { current } from './state';\nexport function seen(): number { return current(); }\n",
      'lib/state.ts': STATE,
    };

    expect(checkOf(application(files))).toBe('taken');
  });

  /**
   * The stated limits: loads the walk does not read, taken, and the reason for each in the standing
   * decisions of the pull request. A specifier a constant of the file gives, and `createRequire(…)`
   * called as it is made, are loads the compile does not name.
   */
  it.each([
    {
      id: 'a specifier a constant of the file gives',
      a: "const name = './state';\nexport async function counted(): Promise<number> { const { bump } = await import(name); return bump(); }\n",
    },
    {
      id: 'the `require` `createRequire` makes, called as it is made',
      a: "import { createRequire } from 'node:module';\nexport function counted(): number { return createRequire(import.meta.url)('./state').bump(); }\n",
    },
  ])('takes, as a limit of the walk, $id', ({ a }) => {
    const files = {
      'lib/a.ts': a,
      'lib/b.ts':
        "import { current } from './state';\nexport function seen(): number { return current(); }\n",
      'lib/state.ts': STATE,
    };

    expect(checkOf(application(files))).toBe('taken');
  });
});
