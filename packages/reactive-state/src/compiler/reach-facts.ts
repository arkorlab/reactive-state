import { asRendered } from './builders.ts';

/**
 * What a route's judgement holds of what the application's code reaches (`reach.ts`), and how it is
 * made of two readings, or read for one side: the facts a reason names, a shared child's besides,
 * what a called operation's module holds, the facts merged, a Client Component's as the server
 * renders it, a cached component's.
 */

/** What was found, each the first of its kind: what a route's `private` reason names. */
export interface Facts {
  /** An identity API the code reaches: `requireUser`, `currentUser`. */
  readonly identity?: string;
  /**
   * A global the code reads that nothing tracks — `Date`, `crypto`, `fetch` — the frames of an
   * error it reads (`stack`, `Error.captureStackTrace`), a module of the platform's it imports
   * (`node:crypto`, `os`, `cloudflare:workers`), or one it loads by a name it computes
   * (`import()`), which the compile cannot classify.
   */
  readonly untracked?: string;
  /**
   * A name the code holds once, as a module loads, that a function of its writes each time it is
   * called — `banner` of `let banner` a setter assigns, a `Map` it `.set()`s, an object a method of
   * writes through `this` (`closed-kept.ts`): what it keeps between calls, which no commit
   * announces the change of — but the application's database, a write through a method of the
   * application's Drizzle of which is a commit (`clientNames`). With the code that keeps it and how,
   * as a reason says it (`kept-reason.ts`).
   */
  readonly kept?: KeptFact;
  /**
   * A use of the application's database a page, or what renders around it, reaches — a call,
   * `orm.select`, or a table or the handle held by another name or handed on, `db.todos`
   * (`databaseUseIn`) — which only the authority's evaluation answers, and Next.js's render of the
   * page throws for: none of a component's or a guard's, which the authority runs.
   */
  readonly database?: string;
  /** A library the code imports, and how: what a reason names of it (`library-reason.ts`). */
  readonly library?: LibraryRead;
  /**
   * What a module the authority's evaluation reaches, or the database's module and what it reaches,
   * runs as it loads that can read the database or make a builder (`closed-at-load.ts`), and what to do
   * of it — `` `publication.ts` runs `orm.select(…)` — which may make a query builder … `` — read
   * only beside a builder of Drizzle's, the route's or the database's module's, as a builder or rows
   * made there would serve every request.
   */
  readonly atLoad?: string;
  /**
   * A module of Drizzle's that builds queries or declares a schema (`builders.ts`): a library to
   * what Next.js renders, but none to what the authority evaluates, whose reads and writes through
   * the application's database it tracks.
   */
  readonly builder?: LibraryRead;
  /** What reads the request: `next/headers`, `connection`. */
  readonly request?: string;
  /**
   * What reads the request's query as a part renders — `useSearchParams`, which a Client Component
   * reads as the server renders it as well as in the browser — wherever in the code a page renders.
   */
  readonly query?: string;
  /**
   * The first server operation the code may call as it runs (`closed-operations.ts`) whose module, or
   * a module that one reaches, holds a fact: what no code of the party's own holds, and a form's
   * action never brings to a render.
   */
  readonly called?: Called;
}

/**
 * A library the code imports (`Facts.library`, `Facts.builder`), as a reason names it: the module
 * as the import names it, the names it brings and how, as the summary of a module reads them
 * (`Imported`, `imported-modules.ts`, of which the readings name no type); and the application's
 * module that imports it, where the walk reached one — by its path, as a reason names it, and
 * whether it is a `'use client'` module, whose code the browser runs too.
 */
export interface LibraryRead {
  readonly specifier: string;
  /** The names it brings, as the module exports them: `default`, `*` for all of them. */
  readonly names: readonly string[];
  /** Of an `export … from`, `again`; of a literal `import()`, `loaded`; of an import, none. */
  readonly form?: 'again' | 'loaded';
  /** Of an import or a re-export whose clause names types alone, inline, those types: `ClassValue`. */
  readonly types?: readonly string[];
  readonly importer?: { readonly file: string; readonly module: string; readonly client: boolean };
  /** Of a module the list of known exports names, why the read is a library read still. */
  readonly known?: KnownRefusal;
}

/**
 * Why a read of a module the list of known exports names (`known-exports.ts`) is a library read
 * still (`known-reads.ts`): `export`, it reads names the list has none of — the default export
 * among them (`names`); `whole`, it reads the module whole, a namespace's import, `export *`, a
 * load, where the list names the exports it has (`exports`); `effect`, it imports for its effect
 * alone a module the list does not say is inert; or what is installed where its code loads the
 * package (`InstalledRefusal`).
 */
export type KnownRefusal =
  | InstalledRefusal
  | { readonly why: 'effect' }
  | { readonly why: 'export'; readonly names: readonly string[] }
  | { readonly why: 'whole'; readonly exports?: readonly string[] };

/**
 * Why the package installed where the code loads a listed module — where the compile's output
 * does, and not where its source's imports resolve to, `output` — is none the list read: `version`,
 * no patch of the minor read (`installed`, `read`); `package`, another by that name, or one of no
 * name (`installed`); `linked`, one a link leads out of every `node_modules` to (`from`, as a
 * reason names it); and `unversioned`, none, or one of no version that can be read. Of a package
 * the listed one loads, its name (`dependency`), where the listed one is the one read.
 */
export type InstalledRefusal = { readonly dependency?: string; readonly output?: true } & (
  | { readonly why: 'linked'; readonly from: string }
  | { readonly why: 'package'; readonly installed: string | undefined }
  | { readonly why: 'unversioned' }
  | { readonly why: 'version'; readonly installed: string; readonly read: string }
);

/**
 * How a module keeps a name between calls: `written`, by a write in place its own code makes each
 * time a function is called; `given`, by a member its top level gives as it loads — of a function,
 * a class — which code may change; `handed`, by a hand-out — returned, handed to a call, held by
 * another value — which other code may write by later; `made`, by a declaration that shows no
 * unchanging value — an instance, what a call answers, a `let`.
 */
export type KeptKind = 'given' | 'handed' | 'made' | 'written';

/**
 * What a module keeps between calls (`Facts.kept`), as a reason says it (`kept-reason.ts`): the
 * name, the first line of the code that keeps it, and how — of a declaration, what it shows the
 * value is (`made`).
 */
export interface KeptFact {
  readonly name: string;
  readonly code: string | undefined;
  readonly kind: KeptKind;
  readonly made?: string;
  /** The module the code is of, by its path, and as a reason names it. */
  readonly file: string;
  readonly module: string;
}

/** A server operation code may call as it runs, and what is found past the call. */
export interface Called {
  /** The export it may call, `track` — `*` where it holds the operation's module whole. */
  readonly operation: string;
  /** The operation's module, as a reason names it: `actions/track.ts`. */
  readonly module: string;
  /**
   * What that module, and the modules it reaches as the authority runs it, hold — and, of what the
   * authority evaluates, what they run as they load beside Drizzle's builders (`Facts.atLoad`),
   * which the call brings before the caller's evaluation.
   */
  readonly facts: Facts;
  /** Whether a guard may call it, which the authority runs of no render. */
  readonly guard?: true;
}

/**
 * What a shared child's facts say of a name a module it reaches holds a value by, though it is no
 * state as it stands (`closed-held.ts`).
 */
export interface HeldFacts {
  /**
   * The first name a module it reaches holds a value by though it is no state as it stands —
   * `viewer` of `viewer.last = ''` — which any code it is handed to may write between calls, a
   * helper among them: by the name, and the module's file. Read of a shell's judgement alone.
   */
  readonly held?: { readonly name: string; readonly file: string };
}

/**
 * What a shared child's code reaches that its one rendering for every viewer cannot hold, which a
 * route's judgement found of the route's whole tree, and a judgement of the child alone does not
 * (`Reach.childFacts`).
 */
export interface ChildFacts extends HeldFacts {
  /**
   * The first name a module it reaches holds state by (`stateIn`) — `box` of `viewer-box.ts` —
   * which what renders for another viewer may write, wherever its code is: by the name, and the
   * module's file.
   */
  readonly state?: { readonly name: string; readonly file: string };
  /**
   * The first name a module the server part runs keeps between calls (`Facts.kept`) — `viewerName`
   * of an operation a helper calls, whose function writes a property of it — which is no state as it
   * stands, though what runs for one viewer leaves there what another's reads: by the name, and the
   * module's file.
   */
  readonly kept?: KeptFact;
  /**
   * What reads the session's identity or the request among what it renders by reference, which the
   * host renders inside the child's cached component (`'use cache'`), where Next.js refuses both.
   */
  readonly cached: Facts;
  /**
   * The first reactive component a module of what it renders by reference imports, by id — of
   * `export { default as Workspace } from '@/components/workspace.reactive'` — which the host
   * renders as a root of its own, for the request's session.
   */
  readonly root?: string;
}

/**
 * What of `facts` a Client Component's code is judged for as the server renders it: an input
 * nothing tracks, what it keeps between calls, a library — what reads the request or its query a
 * page's own reach tells, through every module (`renderedFacts`).
 */
export function renderTimeOf(facts: Facts): Facts {
  const { kept, library, untracked } = asRendered(facts);
  return {
    ...(untracked !== undefined && { untracked }),
    ...(kept !== undefined && { kept }),
    ...(library !== undefined && { library }),
  };
}

/** `facts` with what `more` found that `facts` had not. */
export function mergedFacts(facts: Facts, more: Facts): Facts {
  return { ...more, ...facts };
}

/** What of `facts` a shared child's cached component may not read: the identity, the request. */
export function requestOf(facts: Facts): Facts {
  const { identity, request } = facts;
  return {
    ...(identity !== undefined && { identity }),
    ...(request !== undefined && { request }),
  };
}
