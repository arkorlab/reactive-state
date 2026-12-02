import path from 'node:path';

import { type Expression, type Identifier, type Node, type SourceFile } from 'typescript/ast';

import { ApplicationWrites } from './application-writes.ts';
import { browserOnlyIn } from './browser-only.ts';
import { contextualUntrackedAt } from './cross-event-clock.ts';
import type { Held, Written } from './cross-writes.ts';
import { callsImportedTable } from './database-commits.ts';
import {
  callsHeldTable,
  callsMethodOf,
  callsTable,
  type DatabaseExport,
  databaseNames,
  databaseUseIn,
  readsTopLevel,
  tableNames,
} from './database-handle.ts';
import { type Schema, schemaOf } from './database-schema.ts';
import { importedFacts } from './imported-facts.ts';
import { importsOf, loadsUnnamed, requiredOf } from './imported-modules.ts';
import type { ImportBinding } from './imports.ts';
import { rootOf } from './kept-code.ts';
import { isLibrary, isPlatformModule } from './module-specifiers.ts';
import { documentStateIn, stateIn } from './module-state.ts';
import type { ModuleKind, Modules } from './modules.ts';
import { runsElsewhere } from './runs-elsewhere.ts';
import { keptMethodWrite, keptWrite } from './settled.ts';
import { isScript } from './typescript.ts';
import { firstIn, untrackedAt } from './untracked-reads.ts';
import { type HandedCallees, handedCallees } from './write-handed-callees.ts';
import { handedKept } from './write-handed-values.ts';

export { isFunctionLike } from './runs-elsewhere.ts';

/**
 * What a route's document would take from somewhere other than its params and the database the
 * authority tracks, read off the application's code by its syntax: the session's identity, an input
 * nothing tracks — the clock, randomness, the network, the frames an error is made in — what a
 * function of the code keeps between calls, a library, the request itself. A module of the
 * application's is read whole, and every module of the application's it imports at run time with
 * it, as far as `follow` lets: conservative, as a route is shared only where none of it is found,
 * and the authority's own check at run time stands behind it.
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
   * writes through `this` (`keptWrite`, `settled.ts`): what it keeps between calls, which no commit
   * announces the change of — but the application's database, a write through a table of which is
   * a commit (`callsTable`).
   */
  readonly kept?: string;
  /**
   * A use of the application's database a page, or what renders around it, reaches — a call,
   * `db.todos.findMany`, or a table or the handle held by another name or handed on, `db.todos`
   * (`databaseUseIn`) — which only the authority's evaluation answers, and Next.js's render of the
   * page throws for: none of a component's or a guard's, which the authority runs.
   */
  readonly database?: string;
  /** A library the code imports. */
  readonly library?: string;
  /** What reads the request: `next/headers`, `connection`. */
  readonly request?: string;
  /**
   * What reads the request's query as a part renders — `useSearchParams`, which a Client Component
   * reads as the server renders it as well as in the browser — wherever in the code a page renders.
   */
  readonly query?: string;
}

/**
 * What a shared child's code reaches that its one rendering for every viewer cannot hold, which a
 * route's judgement found of the route's whole tree, and a judgement of the child alone does not
 * (`Reach.childFacts`).
 */
export interface ChildFacts {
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
  readonly kept?: { readonly name: string; readonly file: string };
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

/** What a module loaded by a name the code computes is said to read (`loadsUnnamed`). */
const UNNAMED_LOAD = 'import()';

/** Which modules of the application a read follows, by what each is to the compile. */
export type Follow = (kind: ModuleKind) => boolean;

/** The modules a component's server part, or a guard, reaches: those that run where it runs. */
const SERVER_KINDS: ReadonlySet<ModuleKind> = new Set(['package', 'server', 'shared']);

/** What a component's server part, or a guard, reaches: the modules that run where it runs. */
const followServer: Follow = (kind) => SERVER_KINDS.has(kind);

/** What a page, a layout or a template reaches as Next.js renders it: any module but a component. */
const followRendered: Follow = (kind) => kind !== 'component';

/** Every module of the application's a page reaches, a component's and the browser's among them. */
const followAll: Follow = () => true;

/** A document reads component code across runtimes, but an action reference executes no operation. */
const followStateReads: Follow = (kind) => kind !== 'operations';

/**
 * What Next.js runs of what a page reaches as it renders it: any module but a component, which the
 * authority renders, and a server operation, which runs when it is called, not as a page renders.
 */
const followRenderedCode: Follow = (kind) => kind !== 'component' && kind !== 'operations';

/**
 * What the host runs of what a shared child renders by reference inside the child's cached
 * component (`'use cache'`): what it runs as a page renders (`followRenderedCode`) but a Client
 * Component's, which renders outside it — in the browser, and as the server renders the page.
 */
const followCachedCode: Follow = (kind) => followRenderedCode(kind) && kind !== 'client';

/** No code skipped: a module read whole. */
const WHOLE = (): boolean => false;

/**
 * The first read among `nodes` of an input nothing tracks (`untrackedAt`) — and, with
 * `outsideFunctions`, outside the functions they hold (`runsElsewhere`): what runs as a part
 * renders, not what a handler runs later.
 */
export function untrackedIn(
  nodes: readonly Node[],
  outsideFunctions = false,
  at = untrackedAt,
): string | undefined {
  return firstIn(nodes, at, outsideFunctions ? runsElsewhere : WHOLE);
}

/**
 * What of `facts` a Client Component's code is judged for as the server renders it: an input
 * nothing tracks, what it keeps between calls, a library — what reads the request or its query a
 * page's own reach tells, through every module (`renderedFacts`).
 */
function renderTimeOf(facts: Facts): Facts {
  const { kept, library, untracked } = facts;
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
function requestOf(facts: Facts): Facts {
  const { identity, request } = facts;
  return {
    ...(identity !== undefined && { identity }),
    ...(request !== undefined && { request }),
  };
}

/** The modules no script is that `bindings` import at run time: a JSON document's. */
function documentsOf(bindings: readonly ImportBinding[]): readonly string[] {
  return bindings.flatMap(({ module, typeOnly }) => {
    const { file } = module.target;
    return typeOnly || file === undefined || isScript(file) ? [] : [file];
  });
}

/** What one module of the application's reaches through its imports, read of them alone. */
interface Reaching {
  /** What its imports make of facts: an identity API, a request's, a library, the platform's. */
  readonly imported: Facts;
  /** The application's modules it imports at run time, each with what it is to the compile. */
  readonly reached: readonly {
    readonly file: string;
    readonly kind: ModuleKind;
    /** Whether a value name is supplied, apart from the module's runtime initialization. */
    readonly value: boolean;
  }[];
}

/**
 * The facts of the application's modules, each read once: a module's own, then, through
 * `facts`, of every module of the application's it reaches as far as a `Follow` lets.
 */
export class Reach {
  readonly #modules: Modules;
  /** The application's database, where the compile names one it resolves. */
  readonly #database: DatabaseExport | undefined;
  /** What each module reaches through its imports (`#reachingOf`), read once. */
  readonly #reaching = new Map<string, Reaching>();
  /** What each module holds itself (`#ownOf`), read once, of the modules a judgement asks of. */
  readonly #own = new Map<string, Facts>();
  /** The names each file imports the database by (`databaseNames`), read once. */
  readonly #handles = new WeakMap<SourceFile, ReadonlySet<string>>();
  /** The names each file holds a table of the database by (`tableNames`), read once. */
  readonly #tables = new WeakMap<SourceFile, ReadonlySet<string>>();
  /** What the database's own module declares for the database alone (`schemaOf`), read once. */
  #schema: Schema | undefined;
  /** The first use of the database each file makes (`databaseUseIn`), read once. */
  readonly #uses = new Map<string, string | undefined>();
  /** What each file holds as the server renders it (`#renderedOf`), read once. */
  readonly #rendered = new Map<string, Facts>();
  /** The first name each file holds state by (`#stateOf`), read once. */
  readonly #states = new Map<string, string | undefined>();
  /** By the module that holds it, each name another module writes between calls; read once. */
  #written: ApplicationWrites | undefined;
  /** How a call's callee resolves, and the modules it reads (`handedCallees`). */
  readonly #callees: HandedCallees;

  constructor(modules: Modules, database: DatabaseExport | undefined) {
    this.#modules = modules;
    this.#database = database;
    this.#callees = handedCallees({
      commits: (node, target, held) => this.#commitsTo(node, target, held),
      database,
      parse: (file) => this.#modules.parse(file, false).sourceFile,
      targetOf: (specifier, from) => this.#modules.targetOf(specifier, from).file,
    });
  }

  /** The names `sourceFile` imports the application's database by, under any name. */
  #handlesOf(sourceFile: SourceFile): ReadonlySet<string> {
    let names = this.#handles.get(sourceFile);
    if (names === undefined) {
      const database = this.#database;
      names =
        database === undefined
          ? new Set<string>()
          : databaseNames(sourceFile, database, (specifier) =>
              this.#modules.resolve(specifier, sourceFile.fileName),
            );
      this.#handles.set(sourceFile, names);
    }
    return names;
  }

  /** The names `sourceFile` holds a table of the application's database by (`tableNames`). */
  #tablesOf(sourceFile: SourceFile): ReadonlySet<string> {
    let names = this.#tables.get(sourceFile);
    if (names === undefined) {
      names = tableNames(sourceFile, {
        handlesOf: (each) => this.#handlesOf(each),
        moduleOf: (specifier, from) => {
          const file = this.#modules.resolve(specifier, from);
          return file === undefined || !isScript(file)
            ? undefined
            : this.#modules.parse(file, false).sourceFile;
        },
      });
      this.#tables.set(sourceFile, names);
    }
    return names;
  }

  /**
   * The name a write at `node` keeps between calls (`keptWrite`, `keptMethodWrite`) — but a call of
   * a method of a table of the application's database, of a name the file imports it by
   * (`callsTable`), or of a name that holds the table itself (`callsHeldTable`): a commit the
   * authority tracks.
   */
  #keptAt(node: Node): string | undefined {
    const kept = keptWrite(node) ?? keptMethodWrite(node) ?? handedKept(node, this.#callees);
    if (kept === undefined) {
      return undefined;
    }
    return this.#commits(node, kept) ? undefined : kept.text;
  }

  /**
   * Whether a write at `node` through `root` is a commit the authority tracks: a call of a method of
   * a table of the application's database, of a name the file imports it by (`callsTable`), or of a
   * name that holds the table itself (`callsHeldTable`) — the name as the module binds it, not one a
   * scope around the write declares again (`readsTopLevel`).
   */
  #commits(node: Node, root: Identifier): boolean {
    const sourceFile = node.getSourceFile();
    return (
      readsTopLevel(root) &&
      ((this.#handlesOf(sourceFile).has(root.text) && callsTable(node, root)) ||
        (this.#tablesOf(sourceFile).has(root.text) && callsHeldTable(node, root)))
    );
  }

  /**
   * Whether a write at `node` of `target`, what `held` is, commits to the application's database:
   * through a name the file holds it by (`#commits`), or a call of a method of a table the write
   * reads off the database's own export however the file reaches it — one key off it,
   * `store.db.todos.delete(id)`, `holders.db['todos'].delete(id)` — a commit too. A call of a method
   * of the database's own, `db.remember(id)`, is none: it writes what the database's module holds.
   */
  #commitsTo(node: Node, target: Expression, held: Held): boolean {
    const root = rootOf(target);
    const database = this.#database;
    const throughExport = callsImportedTable(
      node,
      target,
      database,
      (specifier) => this.#modules.targetOf(specifier, node.getSourceFile().fileName).file,
    );
    return (
      (root !== undefined && this.#commits(node, root)) ||
      throughExport ||
      (held.name === database?.name &&
        held.path.length === 1 &&
        callsMethodOf(node, target) &&
        path.resolve(held.holder) === path.resolve(database.file))
    );
  }

  /** The first use of the application's database `file` makes (`databaseUseIn`). */
  #useOf(file: string): string | undefined {
    const database = this.#database;
    if (database !== undefined && !this.#uses.has(file)) {
      const { sourceFile } = this.#modules.parse(file, false);
      this.#uses.set(
        file,
        databaseUseIn(sourceFile, {
          database,
          handles: this.#handlesOf(sourceFile),
          resolve: (specifier) => this.#modules.resolve(specifier, sourceFile.fileName),
        }),
      );
    }
    return this.#uses.get(file);
  }

  /** The first use of the application's database a module of `files` makes (`#useOf`). */
  #useIn(files: Iterable<string>): string | undefined {
    for (const file of files) {
      const use = this.#useOf(file);
      if (use !== undefined) {
        return use;
      }
    }
    return undefined;
  }

  /**
   * What `file` reaches through its imports, and what they make of facts: read of its imports
   * alone, as a walk of the modules the application runs reads them (`writtenIn`).
   */
  #reachingOf(file: string): Reaching {
    const known = this.#reaching.get(file);
    if (known !== undefined) {
      return known;
    }
    const { sourceFile } = this.#modules.parse(file, false);
    let facts: Facts = {};
    const reached: { file: string; kind: ModuleKind; value: boolean }[] = [];
    for (const imported of importsOf(sourceFile)) {
      facts = mergedFacts(facts, importedFacts(imported));
      const target = this.#modules.targetOf(imported.specifier, file);
      if (target.file !== undefined) {
        reached.push({ file: target.file, kind: target.kind, value: imported.names.length > 0 });
      } else if (isLibrary(imported.specifier, target.kind)) {
        facts = mergedFacts(facts, { library: imported.specifier });
      } else if (isPlatformModule(imported.specifier)) {
        facts = mergedFacts(facts, { untracked: imported.specifier });
      }
    }
    // What it loads by `require` it reaches where the module is the application's; a literal one of a
    // library's or the platform's is classified as an import of it is, before the `require` itself
    // is read as an input nothing tracks (`untrackedAt`).
    for (const specifier of requiredOf(sourceFile)) {
      facts = mergedFacts(facts, importedFacts({ names: ['*'], specifier }));
      const target = this.#modules.targetOf(specifier, file);
      if (target.file !== undefined) {
        reached.push({ file: target.file, kind: target.kind, value: true });
      } else if (isLibrary(specifier, target.kind)) {
        facts = mergedFacts(facts, { library: specifier });
      } else if (isPlatformModule(specifier)) {
        facts = mergedFacts(facts, { untracked: specifier });
      }
    }
    const reaching = { imported: facts, reached };
    this.#reaching.set(file, reaching);
    return reaching;
  }

  /**
   * What `file` holds itself: what its imports make of facts (`#reachingOf`), and what its code
   * reads that nothing tracks or keeps between calls, read whole.
   */
  #ownOf(file: string): Facts {
    const known = this.#own.get(file);
    if (known !== undefined) {
      return known;
    }
    const { sourceFile } = this.#modules.parse(file, false);
    const untracked =
      this.untrackedIn([sourceFile]) ?? (loadsUnnamed(sourceFile) ? UNNAMED_LOAD : undefined);
    const kept = this.keptIn([sourceFile]);
    const facts = mergedFacts(this.#reachingOf(file).imported, {
      ...(untracked !== undefined && { untracked }),
      ...(kept !== undefined && { kept }),
    });
    this.#own.set(file, facts);
    return facts;
  }

  /**
   * What `file` holds as the server renders it, as a Client Component's code is judged
   * (`renderTimeOf`): a library or a module of the platform's it imports, and what it reads that
   * nothing tracks or keeps between calls outside the code of the browser alone (`browserOnlyIn`) —
   * an event's handler, an effect's callback, a function nothing else reaches.
   */
  #renderedOf(file: string): Facts {
    let facts = this.#rendered.get(file);
    if (facts === undefined) {
      const { sourceFile } = this.#modules.parse(file, false);
      const skips = browserOnlyIn(sourceFile);
      const untracked =
        firstIn([sourceFile], (node) => this.#untrackedAt(node), skips) ??
        (loadsUnnamed(sourceFile, skips) ? UNNAMED_LOAD : undefined);
      const kept = firstIn([sourceFile], (node) => this.#keptAt(node), skips);
      facts = renderTimeOf(
        mergedFacts(this.#reachingOf(file).imported, {
          ...(untracked !== undefined && { untracked }),
          ...(kept !== undefined && { kept }),
        }),
      );
      this.#rendered.set(file, facts);
    }
    return facts;
  }

  /**
   * What `file` declares for the database alone (`schemaOf`), where it is the application's
   * database's own module — its schema and its seed — read once; none of another module.
   */
  #schemaOf(file: string): Schema | undefined {
    const database = this.#database;
    if (database === undefined || path.resolve(file) !== path.resolve(database.file)) {
      return undefined;
    }
    this.#schema ??= schemaOf(this.#modules.parse(file, false).sourceFile, {
      exported: database.name,
      targetOf: (specifier) => this.#modules.targetOf(specifier, file).file,
    });
    return this.#schema;
  }

  /**
   * The first name `file` holds state by (`stateIn`) — but the application's database, whose
   * writes through a table are commits the authority tracks, by a name the file holds it by or a
   * table of it, and, of the database's own module, its schema and its seed, which nothing writes
   * but through the database (`#schemaOf`) — read once; of a module no script is, a JSON document's
   * object (`documentStateIn`).
   */
  #stateOf(file: string): string | undefined {
    if (!this.#states.has(file)) {
      let held = documentStateIn(file);
      if (isScript(file)) {
        const { sourceFile } = this.#modules.parse(file, false);
        const handles = this.#handlesOf(sourceFile);
        held = stateIn(sourceFile, { handles, schema: this.#schemaOf(file)?.names });
      }
      this.#states.set(file, held);
    }
    return this.#states.get(file);
  }

  /**
   * `files`, and every module of the application's they reach through `follow`, once — but what the
   * database's own module imports for its declaration alone, its schema and its seed, which the
   * database holds (`#schemaOf`); and no module no script is, which reads on through nothing.
   */
  #reachedBeside(files: Iterable<string>, follow: Follow): ReadonlySet<string> {
    const seen = new Set<string>();
    const queue = [...files];
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);
      const declaring = this.#schemaOf(file)?.files;
      for (const next of this.#reachingOf(file).reached) {
        if (follow(next.kind) && isScript(next.file) && declaring?.has(next.file) !== true) {
          queue.push(next.file);
        }
      }
    }
    return seen;
  }

  /**
   * The first name a module of `files`, or one no script is that a script of them imports — a JSON
   * document — holds state by (`#stateOf`), with the module's file.
   */
  #stateIn(files: Iterable<string>): ChildFacts['state'] {
    for (const file of files) {
      const reached = isScript(file) ? this.#reachingOf(file).reached : [];
      // Of the database's own module, but the documents it imports for its declaration alone.
      const declaring = this.#schemaOf(file)?.files;
      const held = reached.flatMap((next) =>
        isScript(next.file) || declaring?.has(next.file) === true ? [] : [next.file],
      );
      for (const each of [file, ...held]) {
        const name = this.#stateOf(each);
        if (name !== undefined) {
          return { file: each, name };
        }
      }
    }
    return undefined;
  }

  /** The first name a module of `files` keeps between calls (`Facts.kept`), with the module's file. */
  #keptOf(files: Iterable<string>): ChildFacts['kept'] {
    for (const file of files) {
      const name = this.#ownOf(file).kept;
      if (name !== undefined) {
        return { file, name };
      }
    }
    return undefined;
  }

  /**
   * The ids of the reactive components `file`, a module of the application's, imports — through
   * value-bearing paths alone, with `valuesOnly`.
   */
  #componentsOf(file: string, valuesOnly = false): readonly string[] {
    return this.#reachingOf(file).reached.flatMap((next) => {
      const id =
        next.kind === 'component' && (!valuesOnly || next.value)
          ? this.#modules.idOf(next.file, next.kind)
          : undefined;
      return id === undefined ? [] : [id];
    });
  }

  /** Runtime dependency reach, or value-bearing paths alone for component render discovery. */
  #reached(files: Iterable<string>, follow: Follow, valuesOnly = false): ReadonlySet<string> {
    const seen = new Set<string>();
    const queue = [...files];
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);
      for (const next of this.#reachingOf(file).reached) {
        if (
          (!valuesOnly || next.value) &&
          follow(next.kind) &&
          isScript(next.file) &&
          !seen.has(next.file)
        ) {
          queue.push(next.file);
        }
      }
    }
    return seen;
  }

  /**
   * What `bindings` make of facts by what they import — an identity API or a request's of the
   * framework's or Next.js's, a library, a module of the platform's — and the application's modules
   * they import that `follow` lets.
   */
  #boundOf(
    bindings: readonly ImportBinding[],
    follow: Follow,
  ): { readonly facts: Facts; readonly files: readonly string[] } {
    let facts: Facts = {};
    const files: string[] = [];
    for (const binding of bindings) {
      if (binding.typeOnly) {
        continue;
      }
      const { specifier, target } = binding.module;
      const name = binding.form === 'namespace' ? '*' : binding.exported;
      facts = mergedFacts(facts, importedFacts({ names: [name], specifier }));
      if (target.file !== undefined && follow(target.kind) && isScript(target.file)) {
        files.push(target.file);
      } else if (target.file === undefined && isLibrary(specifier, target.kind)) {
        facts = mergedFacts(facts, { library: specifier });
      } else if (target.file === undefined && isPlatformModule(specifier)) {
        facts = mergedFacts(facts, { untracked: specifier });
      }
    }
    return { facts, files };
  }

  /**
   * What the modules `files` reach as Next.js renders them (`followRenderedCode`) — a Client
   * Component's among them, which the server renders too — hold as it renders them (`#renderedOf`).
   */
  #clientFacts(files: Iterable<string>): Facts {
    let facts: Facts = {};
    for (const file of this.#reached(files, followRenderedCode)) {
      facts = mergedFacts(facts, this.#renderedOf(file));
    }
    return facts;
  }

  #untrackedAt(node: Node): string | undefined {
    return contextualUntrackedAt(node, this.#modules);
  }

  /**
   * The first module `files` reach — any of the application's — that holds a name another module
   * writes between calls through its import of it (`writtenAcross`), of the modules `roots` — every
   * file the application runs — reach: read once, the roots the first call's.
   */
  writtenIn(files: Iterable<string>, roots: Iterable<string>): Written | undefined {
    this.#written ??= new ApplicationWrites(this.#reached(roots, followAll), this.#callees.reading);
    for (const file of this.#reached(files, followStateReads)) {
      // A module no script is, which a script imports — a JSON document — holds what is written of
      // it as a script does, though nothing reads on through it.
      const held = this.#reachingOf(file).reached.flatMap((next) =>
        isScript(next.file) ? [] : [next.file],
      );
      const written = this.#written.firstIn([file, ...held]);
      if (written !== undefined) return written;
    }
    return undefined;
  }

  /**
   * The first name among `nodes` that the code holds once and a function of it writes each time
   * it is called — assigns, changes in place, or calls a method of that writes through `this` — of
   * what runs, as `firstIn` reads it (with `outsideFunctions`, as `untrackedIn` does): what the code
   * keeps between calls; none the database commits.
   */
  untrackedIn(nodes: readonly Node[], outsideFunctions = false): string | undefined {
    return untrackedIn(nodes, outsideFunctions, (node) => this.#untrackedAt(node));
  }

  keptIn(nodes: readonly Node[], outsideFunctions = false): string | undefined {
    return firstIn(nodes, (node) => this.#keptAt(node), outsideFunctions ? runsElsewhere : WHOLE);
  }

  /** What `files`, modules of the application's, and every module they reach through `follow`, hold. */
  facts(files: Iterable<string>, follow: Follow): Facts {
    let facts: Facts = {};
    for (const file of this.#reached(files, follow)) {
      facts = mergedFacts(facts, this.#ownOf(file));
    }
    return facts;
  }

  /**
   * What the code that reads `bindings` — the imports a component's server part or a guard reads —
   * reaches: what they import (`#boundOf`), and through the application's modules they import, what
   * they hold.
   */
  bindingFacts(bindings: readonly ImportBinding[]): Facts {
    const { facts, files } = this.#boundOf(bindings, followServer);
    return mergedFacts(facts, this.facts(files, followServer));
  }

  /**
   * What the code that reads `bindings` — the imports a component's browser part reads — reaches as
   * the server renders it: what they import (`#boundOf`), and through the application's modules
   * they import, what they hold outside the code of the browser alone (`#clientFacts`).
   */
  browserFacts(bindings: readonly ImportBinding[]): Facts {
    const { facts, files } = this.#boundOf(bindings, followRenderedCode);
    return renderTimeOf(mergedFacts(facts, this.#clientFacts(files)));
  }

  /**
   * What a shared child's code reaches that its one rendering for every viewer cannot hold
   * (`ChildFacts`), of the imports its server part reads (`server`) and of the rest (`rendered`):
   * what it renders by reference, which the host renders inside its cached component
   * (`followCachedCode`). The state of the modules either reaches, which the authority and the host
   * run for every viewer, any of whose code may write it; what a module the server part runs keeps
   * between calls; and of what it renders, what reads the session's identity or the request, and
   * the reactive components its modules import.
   */
  childFacts(server: readonly ImportBinding[], rendered: readonly ImportBinding[]): ChildFacts {
    // From what the server part binds — an action it hands on is no call of it — through every
    // module a helper may call as the authority renders: an operation's, a Client Component's too.
    const ran = this.#reachedBeside(this.#boundOf(server, followServer).files, followRendered);
    const bound = this.#boundOf(rendered, followCachedCode);
    const renders = this.#reached(bound.files, followCachedCode);
    let cached = requestOf(bound.facts);
    let root: string | undefined;
    for (const file of renders) {
      cached = mergedFacts(cached, requestOf(this.#reachingOf(file).imported));
      root ??= this.#componentsOf(file)[0];
    }
    const state =
      this.#stateIn([...ran, ...documentsOf(server)]) ??
      this.#stateIn([...renders, ...documentsOf(rendered)]);
    const kept = this.#keptOf(ran);
    return {
      cached,
      ...(kept !== undefined && { kept }),
      ...(root !== undefined && { root }),
      ...(state !== undefined && { state }),
    };
  }

  /**
   * What `file` — a page, or a layout, a template or a loading state around one — reaches as
   * Next.js renders it: what reads the request, through every module of the application's but a
   * component; what reads its query (`useSearchParams`), through every module of the application's,
   * a Client Component's and a component's browser part among them, as the server renders them too;
   * and the session's identity, an input nothing tracks and a library, through the modules that run
   * where it runs, as a component's server part is judged — itself read whole, as every line of a
   * Server Component may run as it renders, and no Client Component it renders, whose handlers run
   * in the browser. A reactive component it renders is judged as a root's are
   * (`renderedComponents`). And a use of the application's database, through what Next.js runs as
   * it renders it (`followRenderedCode`), which the authority's evaluation alone answers.
   */
  renderedFacts(file: string): Facts {
    const { request } = this.facts([file], followRendered);
    const { query } = this.facts([file], followAll);
    const served = mergedFacts(this.facts([file], followServer), this.#clientFacts([file]));
    const database = this.#useIn(this.#reached([file], followRenderedCode));
    return {
      ...served,
      ...(database !== undefined && { database }),
      ...(request !== undefined && { request }),
      ...(query !== undefined && { query }),
    };
  }

  /**
   * The ids of the reactive components `files` — a page, and the layouts, templates and loading
   * states around it — render as Next.js renders them: each one of them, or a module of the
   * application's they reach but a component, imports. What a component renders in turn the compile
   * reads of the component itself (`sides.refs`), as it reads a root's. With `valuesOnly`, guard
   * association follows value-bearing paths; runtime effects and other facts keep their own reach.
   */
  renderedComponents(
    files: Iterable<string>,
    valuesOnly = false,
    inspect?: (file: string) => void,
  ): ReadonlySet<string> {
    const components = new Set<string>();
    for (const file of this.#reached(files, followRendered, valuesOnly)) {
      inspect?.(file);
      for (const id of this.#componentsOf(file, valuesOnly)) {
        components.add(id);
      }
    }
    return components;
  }
}
