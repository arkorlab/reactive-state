import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type * as RadixUi from 'radix-ui';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { rolldown } from 'rolldown';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import { KNOWN_EXPORTS } from '../src/compiler/known-exports.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { changedBy } from './support/globals-changed.ts';
import { InstalledPackages, type Layer, LAYERS } from './support/installed-packages.ts';
import { HELD_BACK } from './support/known-held-back.ts';
import { BESIDE_SLOT, GLOBALS_IN_NODE, RADIX_UI } from './support/known-readings-radix.ts';
import { READ } from './support/known-readings.ts';

/**
 * What was read and held back from the list of known exports (`HELD_BACK`,
 * `support/known-held-back.ts`): `Slot` of `radix-ui`, read as `known-exports-installed.test.tsx`
 * reads each entry, with every other module an import of it loads, as the package is a barrel of
 * all of Radix's primitives. Each claim of a component holds of it but one: as Node loads it, which
 * the authority runs in, `tslib.js` writes its helpers into the global object. This suite pins that,
 * name by name, so that it says when an upgrade ends it: the entry may join the list then.
 */

/** The names of a CommonJS module's wrapper, which every one of them reads and writes. */
const WRAPPER: ReadonlySet<string> = new Set(['exports', 'module', 'require']);

/** How a bundle of Next.js's server, and one of a Durable Object, resolves what it loads. */
const BUNDLES = [
  ['Next.js’s server', ['node', 'module', 'webpack', 'production', 'import'], ['module', 'main']],
  [
    'a Durable Object',
    ['workerd', 'worker', 'browser', 'production', 'import'],
    ['browser', 'module', 'main'],
  ],
] as const;

/** React's modules, which a bundle here loads from where they are installed. */
const REACT = ['react', 'react-dom', 'react/jsx-runtime'] as const;

/** `names` but those of a CommonJS wrapper. */
function unwrapped(names: readonly string[]): readonly string[] {
  return names.filter((name) => !WRAPPER.has(name));
}

/** A link in each way a member of `Slot` renders one: in `Root`, and in `Slottable` by a `child`. */
function Links({ slot: Slot }: { readonly slot: typeof RadixUi.Slot }): ReactNode {
  return (
    <>
      <Slot.Root className="one">
        <a href="/">Home</a>
      </Slot.Root>
      <Slot.Root className="two">
        <Slot.Slottable child={<a href="/">Home</a>}>{(inner) => <b>{inner}</b>}</Slot.Slottable>
      </Slot.Root>
      <Slot.Slottable>Home</Slot.Slottable>
    </>
  );
}

describe('what was read and held back from the known exports: `Slot` of `radix-ui`', () => {
  let api: API;
  let packages: InstalledPackages;
  let files: readonly string[];
  let outside: readonly string[];

  /** The modules of `Slot` itself, and the barrel's. */
  const own = { ...READ['@radix-ui/react-slot']?.modules, ...RADIX_UI.modules };

  beforeAll(() => {
    api = openTypeScript();
    packages = new InstalledPackages(api);
    ({ files, outside } = packages.reached(packages.entries('radix-ui')));
  });

  afterAll(() => {
    packages[Symbol.dispose]();
    api[Symbol.dispose]();
  });

  it('is none of the list, and is read at the version its entry names', () => {
    expect([...HELD_BACK.keys()].filter((name) => KNOWN_EXPORTS.has(name))).toStrictEqual([]);
    expect(packages.installed('radix-ui')).toBe(`radix-ui@${HELD_BACK.get('radix-ui')?.version}`);
  });

  it('loads the barrel whole in every layer', () => {
    const layers = Object.keys(LAYERS) as Layer[];
    const found = layers.map((layer) => [layer, packages.entry('radix-ui', layer)]);

    expect(Object.fromEntries(found)).toStrictEqual(RADIX_UI.loads);
    expect(new Set(packages.entries('radix-ui'))).toStrictEqual(
      new Set(Object.keys(RADIX_UI.modules)),
    );
  });

  it('finds in the barrel, and in the modules of `Slot`, what was read', () => {
    const found = new Map<string, unknown>();
    const read = new Map<string, unknown>();
    for (const [file, module] of Object.entries(own)) {
      found.set(file, { digest: packages.digest(file), ...packages.findings(file) });
      read.set(file, { keeps: [], reads: [], writes: [], ...module });
    }

    expect(files).toStrictEqual(expect.arrayContaining(Object.keys(own)));
    expect(new Set(outside)).toStrictEqual(new Set(RADIX_UI.outside));
    expect(Object.fromEntries(found)).toStrictEqual(Object.fromEntries(read));
  });

  it('finds in every other module it loads what was read of what it does as it loads', () => {
    const beside = files.filter((file) => !Object.hasOwn(own, file));
    const found = new Map<string, unknown>();
    for (const file of beside) {
      const reads = unwrapped(packages.findings(file, true).reads);
      const writes = unwrapped(packages.findings(file).writes);
      if (reads.length + writes.length > 0) {
        found.set(file, {
          ...(reads.length > 0 && { reads }),
          ...(writes.length > 0 && { writes }),
        });
      }
    }

    expect(Object.fromEntries(found)).toStrictEqual(BESIDE_SLOT.modules);
    expect(packages.digests(beside)).toStrictEqual(BESIDE_SLOT.packages);
  });

  it.each(Object.keys(RADIX_UI.modules))(
    'renders by each member of `Slot`, by `%s`',
    async (file) => {
      const { Slot } = (await import(pathToFileURL(packages.path(file)).href)) as typeof RadixUi;
      const markup = '<a href="/" class="one">Home</a><a href="/" class="two"><b>Home</b></a>Home';

      expect(new Set(Object.keys(Slot))).toStrictEqual(
        new Set(['createSlot', 'createSlottable', 'Root', 'Slot', 'Slottable']),
      );
      expect(Slot.Root).toBe(Slot.Slot);
      expect(Slot.createSlot('Mine')).not.toBe(Slot.createSlot('Mine'));
      expect(renderToStaticMarkup(<Links slot={Slot} />)).toBe(markup);
      expect(renderToStaticMarkup(<Links slot={Slot} />)).toBe(markup);
    },
  );

  it('writes the helpers of `tslib.js` into the global object as Node loads it, and nothing else', () => {
    const urls = packages
      .entries('radix-ui')
      .map((file) => pathToFileURL(packages.path(file)).href);

    for (const url of urls) {
      expect(new Set(changedBy([url]) as readonly string[])).toStrictEqual(
        new Set(GLOBALS_IN_NODE.map((name) => `globalThis.${name}`)),
      );
    }
  });

  it.each(BUNDLES)(
    'writes no global as %s loads it bundled, whole',
    async (_where, conditions, fields) => {
      const directory = mkdtempSync(path.join(tmpdir(), 'reactive-radix-ui-'));
      onTestFinished(() => {
        rmSync(directory, { force: true, recursive: true });
      });
      const build = await rolldown({
        cwd: import.meta.dirname,
        external: [...REACT],
        input: 'radix-ui',
        logLevel: 'silent',
        resolve: { conditionNames: [...conditions], mainFields: [...fields] },
        treeshake: false,
      });
      const { output } = await build.generate({
        paths: Object.fromEntries(REACT.map((name) => [name, import.meta.resolve(name)])),
      });
      await build.close();
      const [chunk] = output;
      const bundle = path.join(directory, 'radix-ui.mjs');
      writeFileSync(bundle, chunk.code);

      // Every package read, of the modules a bundler takes of it.
      expect(Object.keys(chunk.modules).length).toBeGreaterThan(
        Object.keys(BESIDE_SLOT.packages).length,
      );
      expect(changedBy([pathToFileURL(bundle).href])).toStrictEqual([]);
    },
  );
});
