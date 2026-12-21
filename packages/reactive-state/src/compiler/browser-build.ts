/** Whether the current build preserves ordinary browser imports for a projected hook. */

import path from 'node:path';

import { isFile } from '../authority/aliases.ts';
import { appProjectDir, jsxConfigFile, type JsxProject } from './project-jsx.ts';

export const PLATFORM_ADAPTER_ENV = 'REACTIVE_STATE_PLATFORM_ADAPTER';
const NEXT_CONFIG = ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.mts'];
const BABEL_CONFIG = [
  '.babelrc',
  '.babelrc.json',
  '.babelrc.js',
  '.babelrc.mjs',
  '.babelrc.cjs',
  'babel.config.js',
  'babel.config.json',
  'babel.config.mjs',
  'babel.config.cjs',
];

const BROWSER_IMPORTS = Symbol('resolved browser imports');

interface BrowserImports {
  readonly ordinaryImports: boolean;
  readonly propertyImports: boolean;
}

interface CompilerProject {
  readonly appDir?: string | undefined;
  readonly [BROWSER_IMPORTS]?: BrowserImports;
}

// The compile consumes the exact decision that was hashed under the build lock. Only a
// standalone compile, which has no enclosing build, infers the project directory from appDir —
// and of no appDir, a framework's of no App Router whose bundler it cannot tell, takes neither.
export function withBrowserImports<T extends CompilerProject>(
  project: T,
  allowed: BrowserImports,
): T {
  return Object.defineProperty(project, BROWSER_IMPORTS, { value: allowed });
}

/** Next finds an inherited config from the project directory and a Babel config at its root. */
function propertyImports(directory: string): boolean {
  return BABEL_CONFIG.every((name) => !isFile(path.join(directory, name)));
}

function ordinaryImports(
  directory: string,
  candidates: boolean,
  custom = (process.env[PLATFORM_ADAPTER_ENV] ?? '') !== '',
): boolean {
  if (custom || !candidates || (process.env['__NEXT_PRIVATE_STANDALONE_CONFIG'] ?? '') !== '')
    return false;
  for (let here = path.resolve(directory); ; here = path.dirname(here)) {
    if (NEXT_CONFIG.some((name) => isFile(path.join(here, name)))) return false;
    if (path.dirname(here) === here) return true;
  }
}

export function browserImportsAllowed(project: CompilerProject): boolean {
  const recorded = project[BROWSER_IMPORTS]?.ordinaryImports;
  if (recorded !== undefined || project.appDir === undefined) return recorded === true;
  const directory = appProjectDir(project.appDir);
  return ordinaryImports(directory, propertyImports(directory));
}

/** A build can carry a candidate until its adapter checks the resolved loader and alias rules. */
export function propertyImportsAllowed(project: CompilerProject): boolean {
  const recorded = project[BROWSER_IMPORTS]?.propertyImports;
  if (recorded !== undefined || project.appDir === undefined) return recorded === true;
  return propertyImports(appProjectDir(project.appDir));
}

export function browserBuild(
  project: JsxProject & { readonly customBrowserImports?: boolean },
): BrowserImports & {
  readonly jsxConfig: string;
} {
  const candidates = propertyImports(project.projectDir);
  return {
    propertyImports: candidates,
    jsxConfig: jsxConfigFile(project),
    ordinaryImports: ordinaryImports(project.projectDir, candidates, project.customBrowserImports),
  };
}
