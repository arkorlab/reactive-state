import { readFileSync } from 'node:fs';

import type { PlainRouteRegistration, RegisteredRoute, RouteRegistration } from '../routing.ts';

function isCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function isStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** Whether `value` is what each registered route is: its route, its params, its middleware. */
function isNamedRoute(
  value: unknown,
): value is Pick<RegisteredRoute, 'middleware' | 'params' | 'route'> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const route = value as Partial<Record<keyof RegisteredRoute, unknown>>;
  return typeof route.route === 'string' && isStrings(route.params) && isStrings(route.middleware);
}

function isRoute(value: unknown): value is RegisteredRoute {
  if (!isNamedRoute(value)) {
    return false;
  }
  if ('plain' in value) {
    const plain = value as Partial<Record<keyof PlainRouteRegistration, unknown>>;
    return (plain.plain === 'page' || plain.plain === 'handler') && typeof plain.file === 'string';
  }
  const route = value as Partial<Record<keyof RouteRegistration, unknown>>;
  return (
    typeof route.page === 'string' &&
    typeof route.root === 'string' &&
    typeof route.blocking === 'boolean' &&
    typeof route.shared === 'boolean'
  );
}

/**
 * The routes the compile registered (`<out>/manifest.json`): none where it registered none, or
 * where it has written nothing yet.
 */
export function readManifest(file: string): unknown {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- The adapter reads its configured compiler output.
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch (error) {
    if (isCode(error, 'ENOENT')) {
      return undefined;
    }
    throw error;
  }
}

export function registeredRoutes(manifest: unknown, file: string): readonly RegisteredRoute[] {
  const routes = (manifest as { readonly routes?: unknown } | null)?.routes;
  if (routes === undefined) {
    return [];
  }
  if (!Array.isArray(routes) || !routes.every(isRoute)) {
    throw new Error(
      `${file} registers routes this adapter cannot read: it was written by another @arkorlab/reactive-state than the one that builds.`,
    );
  }
  return routes;
}
