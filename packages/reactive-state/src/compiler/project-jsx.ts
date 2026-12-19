import path from 'node:path';

import { isFile } from '../authority/aliases.ts';

/** The Next project running these transforms can keep its reactive sources in another project. */
export interface JsxProject {
  readonly projectDir: string;
  readonly tsconfigPath?: string | undefined;
}

/** The names of a project's TypeScript configuration, in the order TypeScript looks for them. */
const TSCONFIG = 'tsconfig.json';
const JSCONFIG = 'jsconfig.json';

/** Next selects its TypeScript config by project path, with jsconfig.json as the fallback. */
export function jsxConfigFile({ projectDir, tsconfigPath = TSCONFIG }: JsxProject): string {
  const tsconfig = path.resolve(projectDir, tsconfigPath || TSCONFIG);
  return isFile(tsconfig) ? tsconfig : path.resolve(projectDir, JSCONFIG);
}

/** The standalone compiler receives an app or src/app directory. */
export function appProjectDir(appDir: string): string {
  const parent = path.dirname(path.resolve(appDir));
  return path.basename(parent) === 'src' ? path.dirname(parent) : parent;
}

/** The configuration a compile of the `app` directory `appDir` reads the JSX by, as Next.js reads it. */
function conventionalJsxConfig(appDir: string): string {
  return jsxConfigFile({ projectDir: appProjectDir(appDir) });
}

/**
 * The configuration a standalone compile reads the JSX by: of its `app` directory's project, as
 * Next.js reads it; of none, as TypeScript finds a source file's — the nearest directory from the
 * source directory up that holds a `tsconfig.json`, or a `jsconfig.json` — which a framework of no
 * App Router reads its project's of.
 */
export function standaloneJsxConfig(options: {
  readonly appDir?: string | undefined;
  readonly srcDir: string;
}): string {
  if (options.appDir !== undefined) {
    return conventionalJsxConfig(options.appDir);
  }
  const start = path.resolve(options.srcDir);
  for (let here = start; ; here = path.dirname(here)) {
    for (const name of [TSCONFIG, JSCONFIG]) {
      const config = path.join(here, name);
      if (isFile(config)) return config;
    }
    if (path.dirname(here) === here) return path.join(start, JSCONFIG);
  }
}
