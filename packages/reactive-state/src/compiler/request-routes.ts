import { isPlainRoute, type RegisteredRoute } from '../routing.ts';
import { SHARING_OFF } from './emit-host.ts';

/**
 * What a build says of the routes the compile registers whose document the server renders for each
 * request — neither one document every visitor shares nor a shell of one — and why the compile
 * judged each so, as the manifest holds it (`private`, `unshelled`). Such a route is no error, and
 * shows as a later first byte, or a later part of the page, alone: the developer reads here what
 * keeps it from being shared. Of a page it registers no route of, it says nothing.
 */

/** What the lines open with. */
const OPENING =
  '@arkorlab/reactive-state: the server renders these routes for each request, as no one document serves every visitor:';

/** How many routes a line names: the rest it counts. */
const NAMED = 5;

/**
 * Why `route` is rendered for each request: none of a route that is shared or a shell, of one of no
 * reactive root, and where the application turned sharing off, as it knows.
 */
function reasonOf(route: RegisteredRoute): string | undefined {
  if (isPlainRoute(route) || route.shared || route.shell !== undefined) {
    return undefined;
  }
  const { private: reason, unshelled } = route;
  if (reason === undefined || reason === SHARING_OFF) {
    return undefined;
  }
  return unshelled === undefined || unshelled === reason
    ? reason
    : `${reason}; and is no shell: ${unshelled}`;
}

/** The routes `named`, the first few by their names. */
function listed(named: readonly string[]): string {
  const first = named.slice(0, NAMED).join(', ');
  return named.length > NAMED ? `${first} and ${String(named.length - NAMED)} more` : first;
}

/** A line of each reason the compile gives of `routes`, with the routes it gives it of (see above). */
export function requestRouteLines(routes: readonly RegisteredRoute[]): readonly string[] {
  const byReason = new Map<string, string[]>();
  for (const route of routes) {
    const reason = reasonOf(route);
    if (reason !== undefined) {
      byReason.set(reason, [...(byReason.get(reason) ?? []), route.route]);
    }
  }
  return byReason.size === 0
    ? []
    : [OPENING, ...[...byReason].map(([reason, named]) => `- ${listed(named)}: ${reason}`)];
}
