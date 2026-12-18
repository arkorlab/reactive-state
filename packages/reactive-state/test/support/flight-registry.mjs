import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import swc from 'next/dist/build/swc/index.js';
import { rolldown } from 'rolldown';
import { parseSync } from 'rolldown/utils';
/* eslint-enable perfectionist/sort-imports */

// The registry with its resolved client imports represented as Flight references.
export async function withFlightRegistry(source, stem, isShadowed, check) {
  using scratch = isShadowed ? mkdtempDisposableSync(new URL('../.flight-', source)) : undefined;
  const generated = scratch ? pathToFileURL(`${scratch.path}/`) : source;
  const registry = new URL('elements.ts', generated);
  const clientModule = new URL(`${stem}.${isShadowed ? 'ts' : 'tsx'}`, generated);
  if (scratch) {
    cpSync(source, generated, { recursive: true });
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- The shadow only goes in the temporary fixture copy.
    writeFileSync(clientModule, "'use client';\nexport default function Shadow() {}");
  }

  // Resolve the registry and view imports with the bundler so a same-stem client can replace either.
  await using bundle = await rolldown({
    external: (id, _importer, resolved) =>
      resolved ? !id.endsWith('.view.tsx') : !id.startsWith('.'),
    input: fileURLToPath(registry),
    transform: { jsx: 'react-jsx' },
    // This bundle runs directly in Node. Next fixtures preserve JSX for their own build.
    tsconfig: false,
    ...(isShadowed && { resolve: { extensions: ['.ts', '.tsx'] } }),
  });
  const { output } = await bundle.generate({ dir: fileURLToPath(generated), format: 'esm' });
  const react = new URL('../../src/react/', import.meta.url);
  const partFrame = new URL('part-frame.tsx', react);
  const sharedFrame = new URL('shared-frame.tsx', react);
  const frames = new Map([
    [partFrame.href, ['PartFrame', 'PartResync', 'ShellHole']],
    [sharedFrame.href, ['SharedFrame']],
  ]);

  // Mirror Next's client reference registration for the imports reached by the host and fixture.
  const hooks = registerHooks({
    load(url, context, next) {
      if (url === registry.href)
        return { format: 'module', shortCircuit: true, source: output[0].code };
      const named = frames.get(url);
      if (
        !named &&
        !(url.startsWith(generated.href) && (url.endsWith('.tsx') || url === clientModule.href))
      )
        return next(url, context);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Only the generated fixture modules match.
      const source = named ? '' : readFileSync(new URL(url), 'utf8');
      if (named || source.split('\n').includes("'use client';")) {
        const names =
          named ??
          parseSync(fileURLToPath(url), source).module.staticExports.flatMap(({ entries }) => {
            return entries
              .filter((entry) => !entry.isType)
              .map(({ exportName }) =>
                exportName.kind === 'Default' ? 'default' : exportName.name,
              );
          });
        const exports = names
          .map((name) => {
            return name === 'default'
              ? 'export default proxy.default;'
              : `export const ${name} = proxy.${name};`;
          })
          .join('\n');
        return {
          format: 'module',
          shortCircuit: true,
          source: `import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';
            const proxy = flight.createClientModuleProxy(import.meta.url);
            ${exports}`,
        };
      }
      const { code } = swc.transformSync(source, {
        filename: fileURLToPath(url),
        jsc: {
          parser: { syntax: 'typescript', tsx: true },
          target: 'es2022',
          transform: { react: { runtime: 'automatic' } },
        },
        module: { type: 'es6' },
      });
      return { format: 'module', shortCircuit: true, source: code };
    },
    resolve(specifier, context, next) {
      if (specifier === 'next/link' && context.parentURL === registry.href)
        return {
          shortCircuit: true,
          url: 'data:text/javascript,export default function Link(){throw Error("unexpected link")}',
        };
      if (
        specifier === '@arkorlab/reactive-state/next' &&
        context.parentURL?.startsWith(generated.href)
      ) {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,export function operate(){throw Error("unexpected action")}',
        };
      }
      return next(specifier, context);
    },
  });

  try {
    const { elements } = await import(registry.href);
    const { renderTree } = await import('../../src/next/render.ts');
    await check({ clientModule, elements, generated, renderTree });
  } finally {
    hooks.deregister();
  }
}
