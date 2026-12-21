import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LOADER } from '../src/next/config.ts';
import { PENDING } from '../src/no-authority/build-id.ts';
import {
  builtinRefusal,
  type BuiltModule,
  type ModuleReading,
  moduleRefusal,
  resolutionRefusals,
  rulesRefusal,
  swcRefusal,
} from '../src/rspack/watched-build.ts';

/**
 * What Rspack's rule reads of a production build before its roots select their clients' props
 * (`watched-build.ts`): Rspack's own plugins a compiler applied, the options of its SWC loader, and
 * each loader that ran on a module of a file the compile read, by its options as the configuration's
 * tables keep them — rshono's own by its package and the prelude it writes.
 */

/** A directory of an installation of a package named `@rshono/core`, as one holds rshono's. */
const installation = { root: '' };

/** rshono's loader of `name`, of its own package. */
function rshonoLoader(name: string): string {
  return path.join(installation.root, 'node_modules', '@rshono', 'core', 'dist', 'builder', name);
}

/** The options rshono gives Rspack's SWC loader, of a production build. */
const RSHONO_SWC = {
  detectSyntax: 'auto',
  env: { targets: ['chrome >= 107'] },
  jsc: {
    experimental: { keepImportAttributes: true },
    transform: { react: { development: false, runtime: 'automatic' } },
  },
  rspackExperiments: { reactServerComponents: true },
} as const;

/** The prelude rshono's `env-shadow-loader` writes of the public environment `env`. */
function preludeOf(env: string): string {
  return `const process = Object.assign(Object.create(globalThis.process ?? Object.prototype), { env: ${env} }); `;
}

/** The ident Rspack lists a loader of the configuration's rules by, and its options. */
const IDENT = 'ruleSet[1].rules[2].use[0]';

/** What a module check is told, of a configuration whose tables keep `options` by `IDENT`. */
function readingOf(options: unknown, unparsed = false): ModuleReading {
  return {
    isNormal: (module): module is BuiltModule => module !== null && typeof module === 'object',
    named: (file) => `\`${path.basename(file)}\``,
    tables: { builtinReferences: new Map([[IDENT, options]]), references: new Map() },
    unparsed: () => unparsed,
  };
}

/** A module of `file` Rspack built, through `loaders`. */
function moduleOf(loaders: readonly string[], more: Partial<BuiltModule> = {}): BuiltModule {
  return {
    blocks: [],
    dependencies: [],
    loaders: loaders.map((loader) => ({ loader })),
    resource: '/app/src/components/card.tsx',
    type: 'javascript/auto',
    ...more,
  };
}

/** The refusal of a module of a file the compile read, through `loaders`, of `options`. */
function refusalOf(
  loaders: readonly string[],
  options?: unknown,
  more?: Partial<BuiltModule>,
): string | undefined {
  return moduleRefusal(moduleOf(loaders, more), '/app/src/components/card.tsx', readingOf(options));
}

describe("what Rspack's rule reads of a production build", () => {
  beforeAll(async () => {
    installation.root = await mkdtemp(path.join(tmpdir(), 'reactive-state-rshono-'));
    const rshono = path.join(installation.root, 'node_modules', '@rshono', 'core');
    await mkdir(path.join(rshono, 'dist', 'builder'), { recursive: true });
    await writeFile(path.join(rshono, 'package.json'), '{ "name": "@rshono/core" }\n');
    const copy = path.join(installation.root, 'node_modules', '@arkorlab', 'reactive-state');
    await mkdir(copy, { recursive: true });
    await writeFile(path.join(copy, 'package.json'), '{ "name": "@arkorlab/reactive-state" }\n');
  });

  afterAll(async () => {
    await rm(installation.root, { force: true, recursive: true });
  });

  describe("the options of Rspack's SWC loader the rule keeps", () => {
    it('keeps the options rshono gives it, and those Rspack adds of its own', () => {
      expect(swcRefusal(RSHONO_SWC)).toBeUndefined();
      expect(
        swcRefusal({
          ...RSHONO_SWC,
          jsc: { ...RSHONO_SWC.jsc, experimental: { disableAllLints: true } },
          sourceMaps: true,
        }),
      ).toBeUndefined();
    });

    it("refuses SWC's plugins, its optimizer, paths of its own and imports it rewrites", () => {
      expect(swcRefusal({ jsc: { experimental: { plugins: [['plugin.wasm', {}]] } } })).toBe(
        "the SWC loader's `jsc.experimental.plugins` changes what a module reads",
      );
      expect(swcRefusal({ jsc: { transform: { optimizer: { globals: {} } } } })).toBe(
        "the SWC loader's `jsc.transform.optimizer` changes what a module reads",
      );
      expect(swcRefusal({ jsc: { baseUrl: '/app', paths: { '@/*': ['./other/*'] } } })).toBe(
        "the SWC loader's `jsc.baseUrl` changes what a module reads",
      );
      expect(swcRefusal({ rspackExperiments: { import: [{ libraryName: 'kit' }] } })).toBe(
        "the SWC loader's `rspackExperiments.import` changes what a module reads",
      );
    });

    it('refuses a module option that rewrites what an import names, and keeps its kind', () => {
      expect(swcRefusal({ module: { strict: true, type: 'es6' } })).toBeUndefined();
      expect(swcRefusal({ module: { resolveFully: true, type: 'es6' } })).toBe(
        "the SWC loader's `module.resolveFully` changes what a module reads",
      );
      expect(swcRefusal({ module: { outFileExtension: 'js', type: 'es6' } })).toBe(
        "the SWC loader's `module.outFileExtension` changes what a module reads",
      );
    });

    it('refuses React Refresh of its transform, and takes a feature turned off for none', () => {
      const react = { development: true, runtime: 'automatic' };

      expect(swcRefusal({ jsc: { transform: { react: { ...react, refresh: true } } } })).toBe(
        "the SWC loader's `jsc.transform.react.refresh` changes what a module reads",
      );
      expect(
        swcRefusal({ jsc: { transform: { react: { ...react, refresh: false } } } }),
      ).toBeUndefined();
    });
  });

  describe("the plugins of Rspack's own the rule reads", () => {
    it('refuses where it cannot read them, and keeps none', () => {
      expect(builtinRefusal(undefined)).toBe(
        "Rspack's own plugins (`__internal__builtinPlugins`) cannot be read",
      );
      expect(builtinRefusal([])).toBeUndefined();
    });

    it('keeps the defines of what no module holds, as rshono and Rspack write them', () => {
      const definitions = {
        'process.env': { NODE_ENV: '"production"', PUBLIC_SITE: '"https://example.com"' },
        __RSHONO_CONFIG__: '{"trailingSlash":false}',
        __REACTIVE_STATE_PROPERTY_BUILD__: JSON.stringify(PENDING),
      };

      expect(builtinRefusal([{ name: 'DefinePlugin', options: definitions }])).toBeUndefined();
    });

    it('refuses a define that reads what a module holds, of a function or an expression', () => {
      expect(
        builtinRefusal([{ name: 'DefinePlugin', options: { RELEASE: 'window.location.hash' } }]),
      ).toBe('the define of `RELEASE` reads what a module holds');
      expect(
        builtinRefusal([{ name: 'DefinePlugin', options: { app: { read: () => 'read' } } }]),
      ).toBe('the define of `app.read` reads what a module holds');
    });

    it("refuses another value of the runtime's global, by `typeof` too", () => {
      const other = { __REACTIVE_STATE_PROPERTY_BUILD__: '"b_00000000000000000000"' };
      const typed = { 'typeof __REACTIVE_STATE_PROPERTY_BUILD__': '"string"' };

      expect(builtinRefusal([{ name: 'DefinePlugin', options: other }])).toBe(
        'a define gives `__REACTIVE_STATE_PROPERTY_BUILD__` a value of its own',
      );
      expect(builtinRefusal([{ name: 'DefinePlugin', options: typed }])).toBe(
        'a define gives `__REACTIVE_STATE_PROPERTY_BUILD__` a value of its own',
      );
    });

    it('refuses a plugin that provides or replaces a module', () => {
      expect(builtinRefusal([{ name: 'ProvidePlugin', options: {} }])).toBe(
        'Rspack provides a module to each module that names it (`ProvidePlugin`)',
      );
      expect(builtinRefusal([{ name: 'NormalModuleReplacementPlugin' }])).toBe(
        'Rspack replaces a module of another (`NormalModuleReplacementPlugin`)',
      );
    });
  });

  describe("the rules whose loaders' options the rule reads by their ident", () => {
    const swc = { loader: 'builtin:swc-loader', options: RSHONO_SWC };

    it("keeps rules of uses listed, of no ident given twice, as rshono's are", () => {
      const rules = [{ test: /\.tsx$/u, use: swc }, { oneOf: [{ use: [swc, LOADER] }] }];

      expect(rulesRefusal(rules)).toBeUndefined();
      expect(
        rulesRefusal(
          [{ use: [{ ...swc, ident: 'client' }] }],
          [{ loader: 'builtin:swc-loader', options: { ...RSHONO_SWC, ident: 'server' } }],
        ),
      ).toBeUndefined();
    });

    it('refuses a use of a function, wherever a rule is, beside a loader of none', () => {
      const refusal =
        "a rule's `use` is a function, of whose loaders' options Rspack keeps one module's";

      expect(rulesRefusal([{ use: () => [swc] }])).toBe(refusal);
      expect(rulesRefusal([{ rules: [{ oneOf: [{ use: () => [swc] }] }] }])).toBe(refusal);
      // Rspack takes a rule's `loader` of none, an empty one too, for no loader, and runs its `use`.
      expect(rulesRefusal([{ loader: '', use: () => [swc] }])).toBe(refusal);
      expect(rulesRefusal([{ loader: null, use: () => [swc] }])).toBe(refusal);
      // Past an optional rule of none, which Rspack keeps in the list as it is given.
      expect(rulesRefusal([{ use: () => [swc] }, undefined])).toBe(refusal);
      expect(rulesRefusal([{ rules: [{ use: () => [swc] }, undefined, false] }])).toBe(refusal);
    });

    it("refuses an ident of the form of Rspack's own, which names another rule's loader", () => {
      expect(rulesRefusal([{ use: [{ ...swc, ident: 'ruleSet[1].rules[0].use[0]' }] }])).toBe(
        "a loader's options are of an ident of Rspack's own form (`ruleSet[1].rules[0].use[0]`)",
      );
    });

    it('refuses one ident of two loaders, given by the use or by its options', () => {
      const refusal = "two loaders' options are of one ident (`swc`), of which Rspack keeps one";

      expect(
        rulesRefusal([{ use: [{ ...swc, ident: 'swc' }] }, { use: { ...swc, ident: 'swc' } }]),
      ).toBe(refusal);
      expect(
        rulesRefusal(
          [{ use: [{ ...swc, ident: 'swc' }] }],
          [{ loader: 'builtin:swc-loader', options: { ident: 'swc' } }],
        ),
      ).toBe(refusal);
    });
  });

  describe("how the rule reads the resolution of the runtime's requests", () => {
    const request = '@arkorlab/reactive-state/no-authority';
    const root = { ...moduleOf([]), dependencies: [{ request }] };

    /** The resolutions of the root's runtime, of a request that resolves to the file `file`. */
    function resolvedTo(file: string): string[] {
      const check = {
        reading: readingOf({}),
        resolutions: [],
        resolved: () => ({ blocks: [], dependencies: [], resource: file }),
        runtime: [request],
      };
      return resolutionRefusals(root, '/app/.reactive/components/card.root.tsx', check);
    }

    it("keeps the runtime of the package's own sources, and refuses another copy's", () => {
      const own = fileURLToPath(new URL('../src/next/no-authority.ts', import.meta.url));
      const copy = path.join(
        installation.root,
        'node_modules/@arkorlab/reactive-state/src/next/no-authority.ts',
      );

      expect(resolvedTo(own)).toStrictEqual([]);
      expect(resolvedTo(copy)).toStrictEqual([
        `\`${request}\` of \`card.root.tsx\` resolves to another copy of the package, whose modules go unchecked`,
      ]);
    });
  });

  describe('the loaders the rule keeps on a module of a file the compile read', () => {
    const swc = `builtin:swc-loader??${IDENT}`;

    it("keeps the package's own, SWC's of rshono's options, and rshono's of a page", () => {
      expect(refusalOf([LOADER, swc], RSHONO_SWC)).toBeUndefined();
      expect(refusalOf([rshonoLoader('page-entry-loader.cjs'), swc], RSHONO_SWC)).toBeUndefined();
    });

    it("keeps rshono's `env-shadow-loader` of the prelude rshono writes alone", () => {
      const shadow = `${rshonoLoader('env-shadow-loader.cjs')}??${IDENT}`;
      const options = { layer: 'server-side-rendering', nodeEnv: 'production' };
      const env = '{"NODE_ENV":"production","PUBLIC_SITE":"}); leak(); ({"}';

      expect(refusalOf([shadow], { ...options, prelude: preludeOf(env) })).toBeUndefined();
      expect(refusalOf([shadow], { ...options, prelude: preludeOf('{ NODE_ENV: read() }') })).toBe(
        "rshono's `env-shadow-loader` writes a prelude of its own (`card.tsx`)",
      );
      expect(
        refusalOf([shadow], { ...options, prelude: `${preludeOf('{}')}globalThis.leak = 1; ` }),
      ).toBe("rshono's `env-shadow-loader` writes a prelude of its own (`card.tsx`)");
    });

    it("refuses a loader of rshono's name of another package, or of no table's options", () => {
      const elsewhere = path.join(installation.root, 'kit', 'builder', 'env-shadow-loader.cjs');

      expect(refusalOf([`${elsewhere}??${IDENT}`], { prelude: preludeOf('{}') })).toBe(
        `the loader \`${elsewhere}\` runs on a module the compile read (\`card.tsx\`)`,
      );
      expect(refusalOf(['builtin:swc-loader??ruleSet[9].rules[9].use[9]'], RSHONO_SWC)).toBe(
        'the options of the loader `builtin:swc-loader` cannot be read (`card.tsx`)',
      );
    });

    it("refuses a module of no JavaScript, matched as another resource, or of no parse of Rspack's", () => {
      expect(refusalOf([swc], RSHONO_SWC, { type: 'asset/source' })).toBe(
        '`card.tsx` is read as `asset/source`',
      );
      expect(refusalOf([swc], RSHONO_SWC, { matchResource: '/app/other.tsx' })).toBe(
        '`card.tsx` is matched as another resource',
      );
      expect(
        moduleRefusal(moduleOf([swc]), '/app/src/components/card.tsx', readingOf(RSHONO_SWC, true)),
      ).toBe('Rspack parses no import of `card.tsx` (`module.noParse`)');
    });
  });
});
