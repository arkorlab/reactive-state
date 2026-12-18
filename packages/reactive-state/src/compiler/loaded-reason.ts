import type { Modules } from './modules.ts';
import type { Written } from './readings.ts';
import { isScript } from './typescript.ts';

/**
 * How a route's reason words what a module it does not import writes, as it loads, of what the
 * route reads (`SharingSession.writes` finds it): what to write where instead.
 */

/** How a module's whole is named, where a write is of any name it holds. */
const WHOLE = '*';

/** The names a module's whole, or its default, is written by: no name its module declares. */
const UNNAMED: ReadonlySet<string> = new Set(['default', WHOLE]);

/**
 * Where a reason says to write `name` of `holder` instead: where its module declares it, or, of a
 * module no script is, in the document itself.
 */
function declaredAt(holder: string, name: string): string {
  if (!isScript(holder)) {
    return 'in the document itself';
  }
  return UNNAMED.has(name) ? 'where it is declared' : `where \`${name}\` is declared`;
}

/**
 * Why a route is the request's that reads what `written` names, which a module it does not import
 * writes as it loads, and what to do of it: write the value where it is declared, or import the
 * module that writes it where the value is read. Of a module of server operations, the first
 * alone: a route's reach holds one only where the route may call it (`closed-operations.ts`), and no
 * import of it where the value is read makes it the route's. Of a global the route reads by its
 * name, which no module declares, the value is written where it is read. None of no write.
 */
export function loadedReason(
  written: Written | undefined,
  modules: Pick<Modules, 'kindOf' | 'nameOf'>,
): string | undefined {
  if (written === undefined) {
    return undefined;
  }
  const { global, holder, name, writer } = written;
  const reads =
    global === undefined
      ? `reads \`${name}\` of \`${modules.nameOf(holder)}\`, which \`${modules.nameOf(writer)}\``
      : `reads \`${global}\`, a global, which \`${modules.nameOf(writer)}\``;
  const declared = `write the value ${global === undefined ? declaredAt(holder, name) : 'where it is read'}`;
  return modules.kindOf(writer) === 'operations'
    ? `${reads}, a module of server operations this route does not run, writes as it loads: ${declared}`
    : `${reads}, a module this route does not import, writes as it loads: ${declared}, or import that module where it is read`;
}
