import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { NextConfig } from 'next';

import type { Manifest } from '../compiler/manifest.ts';
import {
  type LoaderOptions,
  REACTIVE_SOURCES,
  reactiveRule,
  type TurbopackRules,
} from './config.ts';
import { PROPERTY_BUILD_DEFINE } from './property-build.ts';

type ConsumerImports = NonNullable<Manifest['propertyImports']>;
type Rule = Exclude<TurbopackRules[string], readonly unknown[]>;
type Condition = NonNullable<Rule['condition']>;
const MARKER = PROPERTY_BUILD_DEFINE;

export interface PropertyBuild {
  readonly buildId: string;
  readonly imports: ConsumerImports;
  readonly projectDir: string;
  readonly tsconfigPath: string;
  readonly loader: LoaderOptions;
  /** What the build's code renders its clients through: the authority's host's unless said. */
  readonly runtime?: readonly string[] | undefined;
}

/** What the generated registry and the roots of the authority's build render clients through. */
const AUTHORITY_RUNTIME = [
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  '@arkorlab/reactive-state/next/generated-elements',
  '@arkorlab/reactive-state/next',
  '@arkorlab/reactive-state/react',
];

function isStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/** Older manifests and builds without a proven consumer need no server define. */
export function propertyBuild(
  manifest: unknown,
  loader: LoaderOptions,
  projectDir: string,
  tsconfigPath: string,
): PropertyBuild | undefined {
  const data = manifest as Partial<Record<'propertyImports' | 'buildId', unknown>> | null;
  const inputs = data?.propertyImports as
    | Partial<Record<'files' | 'requests', unknown>>
    | undefined;
  if (
    !inputs ||
    typeof data?.buildId !== 'string' ||
    !data.buildId ||
    !isStrings(inputs.files) ||
    inputs.files.length === 0 ||
    !isStrings(inputs.requests)
  )
    return undefined;
  return {
    buildId: data.buildId,
    imports: { files: inputs.files, requests: inputs.requests },
    loader,
    projectDir,
    tsconfigPath,
  };
}

/** Every match for a supported glob has this basename. Other glob syntax stays a possible match. */
function mayMatch(glob: string, file: string): boolean {
  const segments = glob.split('/');
  const last = segments.pop() ?? '';
  if (segments.some((segment) => !(segment === '**' || /^[\w.-]+$/u.test(segment)))) return true;
  const name = path.basename(file).toLowerCase();
  const extensions = /^\*\.\{([\w,]+)\}$/u.exec(last)?.[1];
  if (extensions !== undefined)
    return extensions.toLowerCase().split(',').includes(path.extname(name).slice(1));
  const parts = last.toLowerCase().split('*');
  if (parts.length > 2 || parts.some((part) => !/^[\w.-]*$/u.test(part))) return true;
  const [start = '', end] = parts;
  return end === undefined ? name === start : name.startsWith(start) && name.endsWith(end);
}

/** A literal, optionally surrounded by quotes, is common to the Rust and JS regexp engines. */
function absentText(condition: RegExp, source: () => string | undefined): boolean {
  if (condition.flags !== '' && condition.flags !== 'u') return false;
  const literal = condition.source
    .replace(/^\[['"]{2}\]/u, '')
    .replace(/\[['"]{2}\]$/u, '')
    .replaceAll(String.raw`\/`, '/');
  if (!/^[\w/@-]+$/u.test(literal)) return false;
  return source()?.includes(literal) === false;
}

/** These imports have no resource query. Unknown conditions remain possible in either client graph. */
function excluded(condition: Condition | undefined, source: () => string | undefined): boolean {
  if (condition === undefined || typeof condition === 'string') return false;
  if ('all' in condition) return condition.all.some((part) => excluded(part, source));
  if ('any' in condition) return condition.any.every((part) => excluded(part, source));
  if ('not' in condition) return false;
  const { query, content } = condition;
  if (query instanceof RegExp && query.flags === '' && !query.test('')) return true;
  return content instanceof RegExp && absentText(content, source);
}

function keepsSources(rules: TurbopackRules, plan: PropertyBuild): boolean {
  const ownRule = reactiveRule(plan.loader);
  const others = Object.entries(rules).filter(
    ([glob, rule]) => glob !== REACTIVE_SOURCES || !isDeepStrictEqual(rule, ownRule),
  );
  for (const file of plan.imports.files) {
    let contents: string | undefined;
    const source = (): string | undefined => {
      try {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- These are the compiler's traced source files in the build workspace.
        contents ??= readFileSync(path.resolve(plan.projectDir, file), 'utf8');
      } catch {
        return undefined;
      }
      return contents;
    };
    for (const [glob, rulesOfFile] of others) {
      if (!mayMatch(glob, file)) continue;
      const items = Array.isArray(rulesOfFile) ? rulesOfFile : [rulesOfFile];
      if (
        items.some(
          (item) =>
            !(typeof item === 'object' && 'condition' in item && excluded(item.condition, source)),
        )
      )
        return false;
    }
  }
  return true;
}

/** Turbopack accepts both package and relative request aliases. For a relative target also
 * check path segments, covering extensionless, normalized and directory imports. */
function usesAlias(alias: string, requests: readonly string[], files: readonly string[]): boolean {
  if (!/^[\w@./-]+$/u.test(alias)) return true;
  if (requests.some((name) => name === alias || name.startsWith(`${alias}/`))) return true;
  if (!alias.startsWith('.') && !alias.startsWith('/')) return false;
  const part = path.posix
    .basename(alias)
    .replace(/\.[cm]?[jt]sx?$/u, '')
    .toLowerCase();
  if (part === '' || part === '.' || part === '..') return true;
  return files.some((file) => {
    return file
      .toLowerCase()
      .split('/')
      .some((word) => word === part || word.replace(/\.[cm]?[jt]sx?$/u, '') === part);
  });
}

function transformsSource(config: NextConfig): boolean {
  const { define, defineServer, ...transforms } = config.compiler ?? {};
  return (
    config.turbopack?.resolveExtensions !== undefined ||
    (config.experimental?.swcPlugins?.length ?? 0) > 0 ||
    Object.values(transforms).some((setting) => setting !== false) ||
    Object.keys(define ?? {}).length > 0 ||
    Object.keys(defineServer ?? {}).some((key) => key !== MARKER)
  );
}

function keepsBindings(config: NextConfig, plan: PropertyBuild): boolean {
  const { requests, files } = plan.imports;
  const tsconfig = path.resolve(
    plan.projectDir,
    config.typescript?.tsconfigPath ?? 'tsconfig.json',
  );
  if (
    tsconfig !== plan.tsconfigPath ||
    transformsSource(config) ||
    requests.some((request) => request.includes('?') || request.includes('#'))
  )
    return false;
  const names = [...requests, ...(plan.runtime ?? AUTHORITY_RUNTIME)];
  const redirects = [
    ...Object.keys(config.turbopack?.resolveAlias ?? {}),
    ...Object.keys(config.modularizeImports ?? {}),
  ];
  return (
    redirects.every((alias) => !usesAlias(alias, names, files)) &&
    keepsSources(config.turbopack?.rules ?? {}, plan)
  );
}

/** Called after the platform adapter returns its final config, before Next builds the server bundle. */
export function definePropertyBuild(config: NextConfig, plan: PropertyBuild | undefined): void {
  const build = plan !== undefined && keepsBindings(config, plan) ? plan.buildId : '';
  const compiler = config.compiler;
  if (
    build === '' &&
    !Object.hasOwn(compiler?.define ?? {}, MARKER) &&
    !Object.hasOwn(compiler?.defineServer ?? {}, MARKER)
  )
    return;
  config.compiler = {
    ...compiler,
    ...(compiler?.define !== undefined &&
      Object.hasOwn(compiler.define, MARKER) && {
        define: { ...compiler.define, [MARKER]: '' },
      }),
    defineServer: { ...config.compiler?.defineServer, [MARKER]: build },
  };
}
