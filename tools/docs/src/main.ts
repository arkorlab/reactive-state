import path from 'node:path';

import { buildSite, REPO_ROOT } from './site.ts';

/**
 * Builds the documentation site from the repository's `docs/`.
 *
 *   node tools/docs/src/main.ts [--out <dir>]
 *
 * The site is written to `dist/docs` unless `--out` names another directory. Every page links to
 * the others relatively, so the written site opens from the file system as from any static server.
 */

const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

function outOf(args: readonly string[]): string | undefined {
  if (args.length === 0) return path.join(REPO_ROOT, 'dist/docs');
  const [flag, value] = args;
  if (value === undefined || flag !== '--out' || args.length !== 2) return undefined;
  return path.resolve(value);
}

function run(args: readonly string[]): number {
  const out = outOf(args);
  if (out === undefined) {
    console.error('Usage: node tools/docs/src/main.ts [--out <dir>]');
    return EXIT_USAGE;
  }
  try {
    const built = buildSite({ docs: path.join(REPO_ROOT, 'docs'), out });
    const prompts = built.pages.reduce((count, page) => count + page.rendered.prompts.length, 0);
    console.log(
      `Built ${String(built.pages.length)} pages (${String(prompts)} prompts) into ${path.relative(process.cwd(), out) || '.'}.`,
    );
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return EXIT_FAILED;
  }
}

process.exitCode = run(process.argv.slice(2));
