import path from 'node:path';

import { specifierLiteral } from './splice.ts';

/**
 * The specifier one output imports another by: a relative path, without its extension, as an import
 * writes it — in single quotes, or escaped where a name in the path asks for it. It begins by `./`
 * or `../` whole: a folder named with a dot (`.reactive`) is beside the importer, and a path that
 * began by it would be a package's.
 */
export function relativeSpecifier(from: string, to: string): string {
  const relative = path.relative(path.dirname(from), to).split(path.sep).join('/');
  const named = relative.startsWith('../') ? relative : `./${relative}`;
  return specifierLiteral(named);
}

/** The module of the authority's Durable Object in the compile's output, and its one export. */
export const DURABLE_OBJECT_MODULE = 'durable-object.mjs';
export const DURABLE_OBJECT_CLASS = 'ReactiveAuthority';
