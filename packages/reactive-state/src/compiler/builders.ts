import type { Facts, LibraryRead } from './reach-facts.ts';

/**
 * Which of a package's modules a route's judgement takes for no library in what the authority
 * evaluates — Drizzle's builders, whose queries the authority runs through the application's
 * database and tracks — provided the modules it reaches run nothing, as they load, that can read the
 * database or make a query builder (`closed-at-load.ts`), and how the facts of each side are read
 * of them: a library to what Next.js renders, which holds no database, as any package is.
 */

/**
 * Drizzle's modules that build queries and declare a schema, each by its one specifier. As
 * `drizzle-orm` 0.45.4 ships them, with every module they import, none reads the clock or `fetch`,
 * or opens a connection, as it runs: what they build reads nothing until a database runs it. Chance
 * is read by `withReplicas` alone, whose default picks one of the replicas it is given — databases a
 * driver makes, each a library — and `crypto` by the query cache a driver's options configure, of a
 * digest. Read them again whenever the dependency is upgraded. Every other module of the package —
 * a driver (`drizzle-orm/d1`, `/node-postgres`, `/pglite`), a path inside one of these — is a
 * library, as any package is, though the root exports the same code: `relations` of
 * `drizzle-orm/relations` is one, and of `drizzle-orm` none.
 *
 * What they build is no state of the module's where it is made in a function: a query builder
 * changes itself as it is refined (`where` sets its condition and answers itself), so one made as
 * the module loads, or a statement prepared of it, would carry one request's refinements into the
 * next. One made in a function and kept by the module is a `kept` write (`closed-kept.ts`); one made as
 * the module loads keeps the builder from being exempted (`asEvaluated`). And what a call of one
 * is handed, it reads alone: the check of what a call hands to code that may write it is told so
 * (`drizzle-values.ts`).
 */
const BUILDERS: ReadonlySet<string> = new Set([
  'drizzle-orm',
  'drizzle-orm/pg-core',
  'drizzle-orm/sqlite-core',
]);

/** Whether `specifier`, imported as it is written, is one of Drizzle's builders. */
export function isBuilder(specifier: string): boolean {
  return BUILDERS.has(specifier);
}

/**
 * What a library the code reads (`read`) is to the facts, by its specifier as it is written: a
 * builder, or a library.
 */
export function libraryFact(read: LibraryRead): Facts {
  return isBuilder(read.specifier) ? { builder: read } : { library: read };
}

/**
 * `facts` as what Next.js renders is judged of them: a builder is a library there, and what a module
 * runs as it loads (`Facts.atLoad`) is no reason of its own, as no builder is exempted there.
 */
export function asRendered(facts: Facts): Facts {
  const { atLoad, builder, ...rest } = facts;
  if (atLoad === undefined && builder === undefined) {
    return facts;
  }
  const library = rest.library ?? builder;
  return library === undefined ? rest : { ...rest, library };
}

/**
 * `facts` as what the authority evaluates is judged of them: a builder is no library there where no
 * module they reach runs, as it loads, code that can read the database or make a query builder
 * (`Facts.atLoad`), which is the reason otherwise — and which is read only beside a builder, of
 * the route's reach or of the database's module's.
 */
export function asEvaluated(facts: Facts): Facts {
  const { atLoad, builder, ...rest } = facts;
  if (atLoad === undefined && builder === undefined) {
    return facts;
  }
  return atLoad === undefined ? rest : { ...rest, atLoad };
}
