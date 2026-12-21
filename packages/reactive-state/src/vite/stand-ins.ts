/**
 * Which modules Vite's plugin of a build that runs no authority answers with a component's root: an
 * import of a component's source (`*.reactive.tsx`) of the application's own, as Next.js's loader
 * takes none of a dependency's (`condition: { not: 'foreign' }`); and not one Vite answers otherwise
 * by its query — its text (`?raw`), its URL (`?url`), a worker of it — which is the source's.
 */

const SUFFIX = '.reactive.tsx';

/** The queries by which Vite answers a module other than as code it runs. */
const OTHERWISE: ReadonlySet<string> = new Set([
  'inline',
  'no-inline',
  'raw',
  'sharedworker',
  'url',
  'worker',
]);

/** The file of the module `id`, and the names of its query. */
function partsOf(id: string): { readonly file: string; readonly query: readonly string[] } {
  const at = id.indexOf('?');
  if (at === -1) return { file: id, query: [] };
  return { file: id.slice(0, at), query: [...new URLSearchParams(id.slice(at + 1)).keys()] };
}

/** The file of the module `id` where it is a component's source the plugin answers, else none. */
export function standInOf(id: string | null): string | undefined {
  if (id === null) return undefined;
  const { file, query } = partsOf(id);
  if (!file.endsWith(SUFFIX) || file.split(/[\\/]/u).includes('node_modules')) return undefined;
  return query.some((name) => OTHERWISE.has(name)) ? undefined : file;
}
