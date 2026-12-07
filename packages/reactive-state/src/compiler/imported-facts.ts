import path from 'node:path';

import type { Imported } from './imported-modules.ts';

/** What an import makes of the session, request and query facts a document reaches. */
export interface ImportedFacts {
  readonly identity?: string;
  readonly request?: string;
  readonly query?: string;
}

/** The framework's module whose identity APIs a component or a guard reads the session by. */
const SERVER = '@arkorlab/reactive-state/server';

/** The identity APIs: each reads the session, whatever it answers. */
const IDENTITY: ReadonlySet<string> = new Set(['currentUser', 'requireUser']);

/** What reads the request in Next.js: the module of `cookies()` and `headers()`, and `connection()`. */
const HEADERS = 'next/headers';
const NEXT_SERVER = 'next/server';
const CONNECTION = 'connection';
/** Next.js's modules of `useSearchParams`, which reads the request's query (`Facts.query`). */
const NEXT_NAVIGATION = 'next/navigation';
const NAVIGATION: ReadonlySet<string> = new Set(['next/compat/navigation', NEXT_NAVIGATION]);
const SEARCH_PARAMS_HOOK = 'useSearchParams';

/**
 * The modules of Next.js's own that hold what its public ones export of the request and of the
 * query, or export it again, by the public module they stand for: an import of them is an import of
 * that. Next.js's navigation for React's server (`navigation.react-server`) is none of them: it
 * holds `notFound` and `redirect`, and no `useSearchParams`.
 */
const HELD_BY: ReadonlyMap<string, string> = new Map([
  ['next/dist/api/headers', HEADERS],
  ['next/dist/api/navigation', NEXT_NAVIGATION],
  ['next/dist/api/server', NEXT_SERVER],
  ['next/dist/client/components/navigation', NEXT_NAVIGATION],
  ['next/dist/server/request/connection', NEXT_SERVER],
  ['next/dist/server/request/cookies', HEADERS],
  ['next/dist/server/request/draft-mode', HEADERS],
  ['next/dist/server/request/headers', HEADERS],
  ['next/dist/server/web/exports', NEXT_SERVER],
  ['next/dist/server/web/exports/index', NEXT_SERVER],
]);

/** Where Next.js builds its own modules a second time, as ES modules, beside the CommonJS ones. */
const ESM_BUILD = 'next/dist/esm/';

/** The path a Next package URL names, without its query or fragment and after filename decoding. */
function nextPath(specifier: string): string {
  if (!specifier.startsWith('next/')) return specifier;
  const [pathname = ''] = specifier.split(/[?#]/u, 1);
  try {
    return path.posix.normalize(decodeURIComponent(pathname)).replace(/\/$/u, '');
  } catch {
    return specifier;
  }
}

/**
 * The module `specifier` names, as the facts of it are read: of its file (`next/headers.js`, which a
 * resolution of `nodenext` asks for) as of the module, of a module of Next.js's own in its ES
 * modules' build (`next/dist/esm/…`) as of the same module's other build, and of a module of
 * Next.js's own that holds what a public one exports (`HELD_BY`) as of that one.
 */
function moduleNamed(specifier: string): string {
  const named = nextPath(specifier);
  const bare = named.endsWith('.js') ? named.slice(0, -'.js'.length) : named;
  const built = bare.startsWith(ESM_BUILD) ? `next/dist/${bare.slice(ESM_BUILD.length)}` : bare;
  return HELD_BY.get(built) ?? built;
}

/** What `name`s of `specifier` make of facts, where the specifier is the framework's or Next.js's. */
export function importedFacts(imported: Imported): ImportedFacts {
  const { names } = imported;
  const specifier = moduleNamed(imported.specifier);
  if (specifier === SERVER) {
    const identity = names.find((name) => name === '*' || IDENTITY.has(name));
    return identity === undefined ? {} : { identity: identity === '*' ? 'requireUser' : identity };
  }
  // A type of it alone reads nothing.
  if (specifier === HEADERS && names.length > 0) {
    return { request: HEADERS };
  }
  if (
    specifier === NEXT_SERVER &&
    names.some((name) => ['*', CONNECTION, 'default'].includes(name))
  ) {
    return { request: CONNECTION };
  }
  if (
    NAVIGATION.has(specifier) &&
    names.some((name) => ['*', 'default', SEARCH_PARAMS_HOOK].includes(name))
  ) {
    return { query: SEARCH_PARAMS_HOOK };
  }
  return {};
}
