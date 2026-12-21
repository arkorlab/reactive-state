import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type * as RadixSlot from '@radix-ui/react-slot';
import type * as Cva from 'class-variance-authority';
import type * as Clsx from 'clsx';
import type * as Cn from 'cn';
import type * as CnEngine from 'cn/engine';
import type * as CnTables from 'cn/tables';
import type * as Lucide from 'lucide-react';
import type { ElementType, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type * as TailwindMerge from 'tailwind-merge';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { KNOWN_EXPORTS } from '../src/compiler/known-exports.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { drawnClasses } from './support/drawn-classes.ts';
import { changedBy } from './support/globals-changed.ts';
import { InstalledPackages, type Layer, LAYERS } from './support/installed-packages.ts';
import { ICON, ICONS, READ } from './support/known-readings.ts';

/**
 * What the list of known exports (`src/compiler/known-exports.ts`) claims of each package it names,
 * read of the package as installed: nothing checks at run time what a listed export does, so this
 * suite is what keeps the list true. Of each entry:
 *
 * - the version installed is the one the entry names, and it names each package its modules reach
 *   besides, but React, by the version installed (`dependencies`);
 * - which file each layer loads (`LAYERS`), and every other file its `exports` names, whatever the
 *   condition: all are read, so a bundler that takes another reads code read here;
 * - every module those files reach, in the package and in the packages it depends on, with what the
 *   closed rules find in each — what it keeps between calls, reads that nothing tracks, and writes of
 *   the globals — and a digest of its bytes, since each was read by hand too
 *   (`support/known-readings.ts`, which says what);
 * - what the entry says the export is, run: `reads`, of arguments frozen whole, calling back no
 *   function among them, the same answer whatever was asked before; `maker`, of a configuration so
 *   frozen, whose answer keeps nothing of a call; `component`, the same markup of the same props;
 * - and, of every file its `exports` names, that no global is another once it has loaded: what an
 *   import or a re-export of its types alone, inline, rests on, which at most loads it.
 *
 * **An upgrade fails here, and that is its use.** Read the package again: each module that is new or
 * of another digest, whole, by hand and not by what the rules say alone. Where the claim still holds,
 * write the version in the list, with those of what the package loads, and in the workspace's
 * catalog, and the files, the digests, the findings and the comments of the readings. Where it does
 * not, take the entry out.
 */

/** The entries by the module an import names, each as `it.each` reads a row. */
const ENTRIES = [...KNOWN_EXPORTS].map(([specifier, entry]) => [specifier, entry] as const);

/** What Node loads for an `import` of each, by its own resolution. */
const BY_NODE: Readonly<Record<string, string>> = {
  '@radix-ui/react-slot': import.meta.resolve('@radix-ui/react-slot'),
  'class-variance-authority': import.meta.resolve('class-variance-authority'),
  'client-only': import.meta.resolve('client-only'),
  clsx: import.meta.resolve('clsx'),
  cn: import.meta.resolve('cn'),
  'lucide-react': import.meta.resolve('lucide-react'),
  'tailwind-merge': import.meta.resolve('tailwind-merge'),
};

/** What the rules find of a module whose reading names nothing. */
const NOTHING = { keeps: [], reads: [], writes: [] } as const;

/** The file that throws as it loads, which no bundle holds. */
const THROWING = 'client-only/error.js';

/** Whether `file` is an icon's module of `lucide-react`, and not their index. */
function isIcon(file: string): boolean {
  return file.includes('/icons/') && !file.endsWith('/icons/index.mjs');
}

/** How many other texts are merged between two answers: past the 1,000 the memo holds at most. */
const OTHERS = 1500;

/** How many calls of `cn` are drawn, of which some are compared with an engine made for each. */
const DRAWN = 24_000;

/** How many classes change beside one that stays, met again and again; and those of a long text. */
const WIDTHS = 400;
const LONG = 300;

/**
 * `value` frozen whole: a write into it, or into what it holds, throws in a module's code. In a
 * CommonJS module that says no `'use strict'`, `clsx`'s and `cn`'s, it is passed over: what is shown
 * there is of its twin, the ES module of the same code.
 */
function frozen<Value>(value: Value): Value {
  const given: unknown = value;
  if (typeof given === 'object' && given !== null) {
    for (const held of Object.values(given)) {
      frozen(held);
    }
    Object.freeze(given);
  }
  return value;
}

/** A function handed to an export, which calls back nothing it is handed. */
function uncalled(): never {
  throw new Error('An export called a function it was handed.');
}

/** A link in `Slot`, `as`, each of props of its own: React freezes an element's props as it is made. */
function LinkIn({
  as: Slot,
  given,
}: {
  readonly as: typeof RadixSlot.Slot;
  readonly given: string;
}): ReactNode {
  return (
    <Slot className={given} style={frozen({ color: 'red' })} onClick={uncalled}>
      <a className="link" href="/" style={frozen({ margin: 0 })} onClick={uncalled}>
        Home
      </a>
    </Slot>
  );
}

/** The markup of `LinkIn`, of the class it is given joined to the link's own. */
function linkOf(given: string): string {
  return `<a class="${given} link" href="/" style="color:red;margin:0">Home</a>`;
}

/** The markup of the icon `Check`, as `lucide-react` draws it. */
function checkOf(size: number, rest: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check${rest}><path d="M20 6 9 17l-5-5"></path></svg>`;
}

/** The path of the installed Next.js's `file`, below its `dist`. */
function nextFile(file: string): string {
  const root = path.dirname(createRequire(import.meta.url).resolve('next/package.json'));
  return path.join(root, 'dist', file);
}

/** A module of the installed Next.js, as text of single spaces, its comments with it. */
function nextText(file: string): string {
  return readFileSync(nextFile(file), 'utf8').replaceAll(/\s+/gu, ' ');
}

/** The files of `specifier` read that an `import` or a `require` of it loads, but its icons'. */
function filesOf(specifier: string): readonly string[] {
  const { loads, modules } = READ[specifier] ?? { loads: {}, modules: {} };
  const directory = path.posix.dirname(Object.values(loads)[0] ?? '');
  return Object.keys(modules).filter((file) => path.posix.dirname(file) === directory);
}

describe('the code the list of known exports was read of, as installed', () => {
  let api: API;
  let packages: InstalledPackages;

  /** The modules of every file `exports` gives for `specifier`, and of what those reach. */
  function modulesOf(specifier: string): ReturnType<InstalledPackages['reached']> {
    return packages.reached(packages.entries(specifier));
  }

  /** What the file `label` exports, as Node loads it. */
  async function loaded<Exports>(label: string): Promise<Exports> {
    return (await import(pathToFileURL(packages.path(label)).href)) as Exports;
  }

  beforeAll(() => {
    api = openTypeScript();
    packages = new InstalledPackages(api);
    // Each file the suite names by its label is found as its package's are.
    for (const [specifier] of ENTRIES) {
      modulesOf(specifier);
    }
  });

  afterAll(() => {
    packages[Symbol.dispose]();
    api[Symbol.dispose]();
  });

  it('reads every package the list names', () => {
    expect(new Set(Object.keys(READ))).toStrictEqual(new Set(KNOWN_EXPORTS.keys()));
  });

  it.each(ENTRIES)('reads `%s` at the version its entry names', (specifier, entry) => {
    expect(packages.installed(specifier)).toBe(`${entry.package}@${entry.version}`);
  });

  it.each(ENTRIES)(
    'names in its entry each package `%s` loads, as it was read',
    (specifier, entry) => {
      const { files } = modulesOf(specifier);

      expect(packages.dependencies(specifier, files)).toStrictEqual(entry.dependencies ?? {});
    },
  );

  describe('of which file each layer loads', () => {
    it.each(Object.entries(READ))('loads `%s` as it was read', (specifier, { loads, modules }) => {
      const layers = Object.keys(LAYERS) as Layer[];
      const found = layers.map((layer) => [layer, packages.entry(specifier, layer)]);

      expect(Object.fromEntries(found)).toStrictEqual(loads);
      // And whatever else its `exports` names for it was read beside them.
      expect(Object.keys(modules)).toStrictEqual(
        expect.arrayContaining([...Object.values(loads), ...packages.entries(specifier)]),
      );
    });

    it.each(Object.entries(BY_NODE))('loads `%s` in Node as Node finds it', (specifier, url) => {
      expect(packages.path(packages.entry(specifier, 'the authority in Node'))).toBe(
        fileURLToPath(url),
      );
    });

    it('resolves by the conditions the installed Next.js gives webpack', () => {
      // Server Components: `react-server`, before what every layer resolves by, webpack's own.
      expect(nextText('build/webpack-config.js')).toContain(
        "const conditionNames = [ ...isEdgeServer ? [ _resolve.edgeConditionName ] : [], // inherits Webpack's default conditions '...' ]; const reactServerConditionNames = [ 'react-server', // We could just use `'...'`. Explicit spread makes it more obvious. ...conditionNames ];",
      );

      const webpack = nextText('compiled/webpack/bundle5.js');

      // `webpack` and the mode's; `node` of the server's layers, `browser` of the browser's; and of
      // an `import`, `import` and `module`, or of a `require`, `require` and `module`.
      expect(webpack).toMatch(/\["webpack"\];\w+\.push\(\w+==="development"\?/u);
      expect(webpack).toMatch(
        /if\(\w+\.node\)\w+\.push\("node"\);if\(\w+\.web\)\w+\.push\("browser"\)/u,
      );
      expect(webpack).toContain('conditionNames:["import","module","..."]');
      expect(webpack).toContain('conditionNames:["require","module","..."]');
    });

    it('is bundled by Next.js, which asks a barrel of one of them, the icons’, for a file each', () => {
      const external = nextText('lib/server-external-packages.jsonc');
      const [, optimized = ''] = nextText('server/config.js').split(
        '.optimizePackageImports = [',
        2,
      );
      const [names = ''] = optimized.split(']', 1);

      expect(names).toContain("'date-fns'");
      expect([...KNOWN_EXPORTS.keys()].filter((name) => names.includes(`'${name}'`))).toStrictEqual(
        ['lucide-react'],
      );
      expect(
        [...KNOWN_EXPORTS.keys()].filter((name) => external.includes(`"${name}"`)),
      ).toStrictEqual([]);
    });

    it('is Next.js’s own copy, of `client-only`: the same modules, and the empty one of a Client Component', () => {
      expect(nextText('build/create-compiler-aliases.js')).toContain(
        "return isServer ? { 'server-only$': 'next/dist/compiled/server-only/empty', 'client-only$': 'next/dist/compiled/client-only/error',",
      );
      expect(nextText('build/create-compiler-aliases.js')).toContain(
        "} : { 'server-only$': 'next/dist/compiled/server-only/index', 'client-only$': 'next/dist/compiled/client-only/index',",
      );
      expect(readFileSync(nextFile('compiled/client-only/index.js'), 'utf8')).toBe('');
      expect(packages.text('client-only/index.js')).toBe('');
      expect(readFileSync(nextFile('compiled/client-only/error.js'), 'utf8')).toBe(
        packages.text(THROWING),
      );
    });
  });

  describe('of what each module keeps, reads and writes', () => {
    it.each(Object.entries(READ))('finds in `%s` what was read', (specifier, reading) => {
      const { files, outside } = modulesOf(specifier);
      const found = files
        .filter((file) => !isIcon(file))
        .map((file) => {
          const { keeps, reads, writes } = packages.findings(file);
          // But each icon's nodes, of the one module that holds them all.
          const named = keeps.filter((name) => !name.startsWith('__iconData'));
          return [file, { digest: packages.digest(file), keeps: named, reads, writes }];
        });
      const read = new Map<string, unknown>();
      for (const [file, module] of Object.entries(reading.modules)) {
        read.set(file, { ...NOTHING, ...module });
      }

      expect(Object.fromEntries(found)).toStrictEqual(Object.fromEntries(read));
      expect(outside).toStrictEqual(reading.outside);
    });

    it('finds in each icon of `lucide-react` its nodes and the component made of them', () => {
      const icons = modulesOf('lucide-react').files.filter((file) => isIcon(file));
      const others = icons.filter((file) => {
        const name = ICON.exec(packages.text(file))?.groups?.['name'] ?? '';
        const { keeps, reads, writes } = packages.findings(file);
        const all = [...keeps, ...reads, ...writes].join(', ');
        return name === '' || all !== `${name} (made), __iconData (handed)`;
      });

      expect(others).toStrictEqual([]);
      expect(icons).toHaveLength(ICONS);
    });

    it('names an icon by each export of `lucide-react` but those its entry leaves out', () => {
      const lines = packages.text('lucide-react/dist/esm/lucide-react.mjs').split('\n');
      const exporting = lines.filter((line) => line.startsWith('export {'));
      const exported = new Set<string>();
      const others = new Set<string>();
      for (const line of exporting) {
        const [names = '', from = ''] = line.slice('export { '.length).split(' }', 2);
        for (const written of names.split(', ')) {
          const name = written.split(' as ').at(-1) ?? written;
          exported.add(name);
          if (!from.startsWith(" from './icons/") || !written.startsWith('default as ')) {
            others.add(name);
          }
        }
      }
      const assigned = packages
        .text('lucide-react/dist/cjs/lucide-react.js')
        .split('\n')
        .filter((line) => line.startsWith('exports.'))
        .map((line) => line.slice('exports.'.length).split(' = ', 1)[0]);

      expect(others).toStrictEqual(new Set(KNOWN_EXPORTS.get('lucide-react')?.otherwise?.but));
      expect(exported.size).toBeGreaterThan(ICONS);
      // The one module Node loads exports the same.
      expect(new Set(assigned)).toStrictEqual(exported);
    });
  });

  describe('of what each does as it is called, of arguments frozen whole', () => {
    it.each(filesOf('clsx'))('reads what `clsx` is handed, by `%s`', async (file) => {
      const exports = await loaded<typeof Clsx>(file);
      const { clsx } = exports;
      const given = frozen(['a', 0, ['b', { c: true, d: uncalled }], { e: false }, uncalled]);

      expect(clsx(given as Clsx.ClassValue)).toBe('a b c d');
      expect(clsx(given as Clsx.ClassValue)).toBe('a b c d');
      expect(exports.default).toBe(clsx);
    });

    it.each(filesOf('tailwind-merge'))(
      'reads what `twMerge` and `twJoin` are handed, and keeps its own answers alone, by `%s`',
      async (file) => {
        const { createTailwindMerge, getDefaultConfig, twJoin, twMerge } =
          await loaded<typeof TailwindMerge>(file);
        const given = frozen(['px-2 hover:p-4', ['px-4', ['', false, 'hover:p-2']], null] as const);

        expect(twJoin(...given)).toBe('px-2 hover:p-4 px-4 hover:p-2');
        expect(twMerge(...given)).toBe('px-4 hover:p-2');

        const asked = [
          'p-1 p-2',
          'text-lg/7 leading-9',
          '!text-lg/7 leading-9',
          'md:p-1 md:px-2 p-3',
          '[color:red] [color:blue]',
          'constructor __proto__ p-1',
          'bg-[#fff] bg-red-500',
          '',
        ];
        // What one that has kept nothing yet answers each, whatever `twMerge` keeps.
        const alone = asked.map((text) => createTailwindMerge(getDefaultConfig)(text));

        expect(asked.map((text) => twMerge(text))).toStrictEqual(alone);

        for (let index = 0; index < OTHERS; index += 1) {
          twMerge(`p-${String(index)} m-${String(index)}`);
        }

        expect(asked.map((text) => twMerge(text))).toStrictEqual(alone);
        expect(twMerge(...given)).toBe('px-4 hover:p-2');
      },
    );

    it.each(['js', 'cjs'])(
      'reads what each of `cn` is handed, and keeps its own answers alone, by `index.%s`',
      async (form) => {
        const { clsx, cn, twJoin, twMerge } = await loaded<typeof Cn>(`cn/dist/index.${form}`);
        const { createCn } = await loaded<typeof CnEngine>(`cn/dist/engine.${form}`);
        const { default: tables } = await loaded<typeof CnTables>(`cn/dist/tables.${form}`);
        const given = frozen(['px-2 p-4', ['px-4', { 'p-2': true, 'p-9': false }], uncalled, 0]);

        expect(clsx(given as Cn.ClassValue)).toBe('px-2 p-4 px-4 p-2');
        expect(cn(given as Cn.ClassValue)).toBe('p-2');
        expect(twJoin('px-2', frozen(['px-4', null]))).toBe('px-2 px-4');
        expect(twMerge('px-2', frozen(['px-4', null]))).toBe('px-4');

        // Whatever was asked before, what one that has kept nothing yet answers: of arguments drawn
        // as a list's rows give them, some alike again and again, and of more modifiers and
        // properties than either table of its numbers holds.
        const differing = drawnClasses(DRAWN).filter((drawn) => {
          const classes = frozen(drawn);
          const alone = classes.compared ? createCn(tables)(...classes.values) : undefined;
          const answer = cn(...classes.values);
          const merged = twMerge(clsx(...classes.values));
          return merged !== answer || (classes.compared && answer !== alone);
        });

        expect(differing).toStrictEqual([]);

        // A class that stays beside one that changes, as a row's does, which has a memo of its own
        // (`churnLookup`, 803-818); and one text of more classes than it first has room for (301-314).
        const beside = [
          ['w-1 p-2', 'p-2'],
          ['p-2 hover:w-3', 'p-2 hover:w-3'],
          ['mine w-full', 'mine'],
        ] as const;
        const widths = Array.from({ length: OTHERS }, (_, at) => `w-${String(at % WIDTHS)}`);
        const wrong = beside.flatMap(([first, kept]) =>
          widths.filter((width) => cn(first, width) !== `${kept} ${width}`),
        );
        const many = Array.from({ length: LONG }, (_, at) => `m${String(at)}`).join(' ');

        expect(wrong).toStrictEqual([]);
        expect(cn(`${many} p-1 p-2`)).toBe(`${many} p-2`);
      },
    );

    it.each(filesOf('class-variance-authority'))(
      'makes by `cva` what keeps nothing of a call, and reads what `cx` is handed, by `%s`',
      async (file) => {
        const { cva, cx } = await loaded<typeof Cva>(file);
        const made: typeof cva = (base, config) => cva(base, frozen(config));
        const badge = made('badge', {
          compoundVariants: [{ class: 'loud', size: 'lg', tone: 'on' }],
          defaultVariants: { size: 'sm', tone: 'off' },
          variants: { size: { lg: 'lg', sm: 'sm' }, tone: { off: 'off', on: 'on' } },
        });

        expect(badge()).toBe('badge sm off');
        expect(badge(frozen({ class: 'mine', size: 'lg', tone: 'on' }))).toBe(
          'badge lg on loud mine',
        );
        expect(badge()).toBe('badge sm off');
        expect(new Set(Reflect.ownKeys(badge))).toStrictEqual(new Set(['length', 'name']));
        expect(cx(frozen(['a', { b: uncalled }]) as Clsx.ClassValue)).toBe('a b');
      },
    );

    it.each(filesOf('@radix-ui/react-slot'))(
      'renders `Slot` of its props and its child’s alone, by `%s`',
      async (file) => {
        const { Slot } = await loaded<typeof RadixSlot>(file);
        const rendered = (given: string): string =>
          renderToStaticMarkup(<LinkIn as={Slot} given={given} />);

        expect(rendered('one')).toBe(linkOf('one'));
        expect(rendered('two')).toBe(linkOf('two'));
        expect(rendered('one')).toBe(linkOf('one'));
      },
    );

    it.each([
      ['lucide-react/dist/esm/lucide-react.mjs', 'Check'],
      ['lucide-react/dist/esm/icons/check.mjs', 'default'],
      ['lucide-react/dist/cjs/lucide-react.js', 'Check'],
    ] as const)('renders an icon of its props alone, by `%s`', async (file, name) => {
      const exports = await loaded<Readonly<Record<string, ElementType<Lucide.LucideProps>>>>(file);
      const Check = exports[name] ?? uncalled;
      const mine = checkOf(24, ' mine" aria-hidden="true"');
      const rendered = (): string =>
        renderToStaticMarkup(<Check className="mine" onClick={uncalled} />);

      expect(rendered()).toBe(mine);
      expect(renderToStaticMarkup(<Check aria-label="Done" size={16} />)).toBe(
        checkOf(16, '" aria-label="Done"'),
      );
      expect(rendered()).toBe(mine);
    });

    it('throws as `client-only` loads where a Server Component would load it', async () => {
      await expect(loaded(THROWING)).rejects.toThrow(
        'This module cannot be imported from a Server Component module.',
      );
    });
  });

  it.each(ENTRIES)('writes no global as any file of `%s` loads', (specifier) => {
    const files = packages.entries(specifier).filter((file) => file !== THROWING);

    expect(files).not.toHaveLength(0);
    expect(changedBy(files.map((file) => pathToFileURL(packages.path(file)).href))).toStrictEqual(
      [],
    );
  });

  it('says what a module that does writes', () => {
    expect(
      changedBy([
        'data:text/javascript,globalThis.kept = 1; Array.prototype.last = 1; Date.now = 1;',
      ]),
    ).toStrictEqual(
      expect.arrayContaining(['globalThis.kept', 'Array.prototype.last', 'Date.now']),
    );
  });
});
