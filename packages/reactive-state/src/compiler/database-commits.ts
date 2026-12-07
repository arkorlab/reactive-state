import type { Expression, Node } from 'typescript/ast';

import { callsMethodOf, type DatabaseExport } from './database-handle.ts';
import { heldByValue } from './write-origins.ts';

/**
 * A table commit reached through the configured database export before re-export origin following
 * erases that identity: `stores.store.todos.delete(id)` of `@/store#store`.
 */
export function callsImportedTable(
  node: Node,
  target: Expression,
  database: DatabaseExport | undefined,
  resolve: (specifier: string) => string | undefined,
): boolean {
  if (database === undefined || !callsMethodOf(node, target)) return false;
  const origins = heldByValue(target, []);
  return (
    origins.length > 0 &&
    origins.every(({ imported, path, returned, local }) => {
      return (
        returned === undefined &&
        local !== true &&
        imported.name === database.name &&
        path.length === 1 &&
        resolve(imported.specifier) === database.file
      );
    })
  );
}
