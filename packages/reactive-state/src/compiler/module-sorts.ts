import type { ImportBinding } from './imports.ts';
import { isScript } from './typescript.ts';

/**
 * What a module a route's code imports is to the reading of what it reaches (`reach.ts`), where no
 * specifier says it (`module-specifiers.ts`): a document no script is.
 */

/** The modules no script is that `bindings` import at run time: a JSON document's. */
export function documentsOf(bindings: readonly ImportBinding[]): readonly string[] {
  return bindings.flatMap(({ module, typeOnly }) => {
    const { file } = module.target;
    return typeOnly || file === undefined || isScript(file) ? [] : [file];
  });
}
