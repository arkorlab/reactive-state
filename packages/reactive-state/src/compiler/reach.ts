import { type Expression, type Identifier, type Node, type SourceFile } from 'typescript/ast';

import { ApplicationModules, ApplicationUses } from './application-modules.ts';
import { asEvaluated, asRendered, libraryFact } from './builders.ts';
import {
  callsMethodOf,
  type DatabaseExport,
  databaseUseIn,
  readsTopLevel,
} from './database-handle.ts';
import { firstIn } from './first-runs.ts';
import { importedFacts } from './imported-facts.ts';
import type { ImportBinding } from './imports.ts';
import { rootOf } from './kept-code.ts';
import { keptFactOf } from './kept-reason.ts';
import type { KnownKind, KnownModule } from './known-exports.ts';
import { installedRefusal, kindOf, knownOf, type PackagePlace } from './known-reads.ts';
import { unnamedLoadIn } from './load-specifiers.ts';
import { documentsOf } from './module-sorts.ts';
import { isLibrary, isPlatformModule } from './module-specifiers.ts';
import { documentStateIn, stateAmong } from './module-state.ts';
import type { ModuleKind, Modules } from './modules.ts';
import { namedFirst } from './named-writes.ts';
import {
  type Called,
  type ChildFacts,
  type Facts,
  type KeptFact,
  type LibraryRead,
  mergedFacts,
  renderTimeOf,
  requestOf,
} from './reach-facts.ts';
import type { Edge, Readings, SharingSession, Within, Written } from './readings.ts';
import { isScript } from './typescript.ts';

/**
 * What a route's document would take from somewhere other than its params and the database the
 * authority tracks, read off the application's code by its syntax: the session's identity, an input
 * nothing tracks — the clock, randomness, the network, the frames an error is made in — what a
 * function of the code keeps between calls, a library — but, in what the authority evaluates,
 * Drizzle's builders (`builders.ts`) — the request itself. A module of the application's is read
 * whole, and every module of the application's it imports at run time with it, as far as `follow`
 * lets: conservative, as a route is shared only where none of it is found, and the authority's own
 * check at run time stands behind it.
 */

/**
 * Which modules of the application a read follows, by what each is to the compile — and, of an
 * operation's module, by whether its importer may call it (`closed-operations.ts`).
 */
export type Follow = (kind: ModuleKind, called?: boolean) => boolean;

/** The modules a component's server part, or a guard, reaches: those that run where it runs. */
const SERVER_KINDS: ReadonlySet<ModuleKind> = new Set(['package', 'server', 'shared']);

/** What a component's server part, or a guard, reaches: the modules that run where it runs. */
const followServer: Follow = (kind) => SERVER_KINDS.has(kind);

/** What a page, a layout or a template reaches as Next.js renders it: any module but a component. */
const followRendered: Follow = (kind) => kind !== 'component';

/** Every module of the application's a page reaches, a component's and the browser's among them. */
const followAll: Follow = () => true;

/**
 * A document reads component code across runtimes, but an action reference executes no operation:
 * an operation's module is read where its importer may call it.
 */
const followStateReads: Follow = (kind, called) => kind !== 'operations' || called === true;

/**
 * What Next.js runs of what a page reaches as it renders it: any module but a component, which the
 * authority renders, and a server operation, which runs when it is called, not as a page renders.
 */
const followRenderedCode: Follow = (kind) => kind !== 'component' && kind !== 'operations';

/** What Next.js runs as it renders (`followRenderedCode`), and an operation's module it may call. */
const followRenderedCalls: Follow = (kind, called) => followRenderedCode(kind) || called === true;

/** What runs where a server part runs (`followServer`), and an operation's module it may call. */
const followServerCalls: Follow = (kind, called) => followServer(kind) || called === true;

/**
 * What the host runs of what a shared child renders by reference inside the child's cached
 * component (`'use cache'`): what it runs as a page renders (`followRenderedCode`) but a Client
 * Component's, which renders outside it — in the browser, and as the server renders the page.
 */
const followCachedCode: Follow = (kind) => followRenderedCode(kind) && kind !== 'client';

/** No code skipped: a module read whole. */
const WHOLE = (): boolean => false;

/** What one module of the application's reaches through its imports, read of them alone. */
interface Reaching {
  /** What its imports make of facts: an identity API, a request's, a library, the platform's. */
  readonly imported: Facts;
  /**
   * The application's modules it imports at run time, each with what it is to the compile — and,
   * of an operation's module it may call, the export it may call (`SharingSession.operationsOf`).
   */
  readonly reached: readonly Edge[];
}

/**
 * How a `Reach` opens its session (`Readings.sharing.open`), beside the modules and the roots it is
 * given: of the readings `sharing` answers by — the loader's (`Modules.readings`) where none is
 * given — and with the calls of each module's export another `Reach` built already (`uses`).
 */
interface Opening {
  /** What answers the judgement's questions: the loader's readings' where none is given. */
  readonly sharing?: Readings['sharing'] | undefined;
  /** The calls of each module's export in the modules the application runs, built once. */
  readonly uses?: ApplicationUses;
}

/**
 * The facts of the application's modules, each read once: a module's own, then, through
 * `facts`, of every module of the application's it reaches as far as a `Follow` lets.
 */
export class Reach {
  readonly #modules: Modules;
  /** What answers the judgement's questions of the application's code (`Readings.sharing`). */
  readonly #session: SharingSession;
  /** What each module reaches through its imports (`#reachingOf`), read once. */
  readonly #reaching = new Map<string, Reaching>();
  /** What each module holds itself (`#ownOf`), read once, of the modules a judgement asks of. */
  readonly #own = new Map<string, Facts>();
  /** The first use of the database each file makes (`databaseUseIn`), read once. */
  readonly #uses = new Map<string, string | undefined>();
  /** What each file holds as the server renders it (`#renderedOf`), read once. */
  readonly #rendered = new Map<string, Facts>();
  /** The first name each file holds state by (`#stateOf`), read once. */
  readonly #states = new Map<string, string | undefined>();
  /** By the module that holds it, each name another module writes between calls; read once. */
  #written: ReturnType<SharingSession['writes']> | undefined;
  /** Every module the application runs, of the roots the compile gave, or else the first call's. */
  readonly #application: ApplicationModules;

  /**
   * `given` says how the session is opened (`Opening`): the calls of each module's export alone,
   * as the routes' judgement hands them (`ApplicationUses`), or an `Opening` whole.
   */
  constructor(
    modules: Modules,
    named: DatabaseExport | undefined,
    roots?: readonly string[],
    given?: ApplicationUses | Opening,
  ) {
    this.#modules = modules;
    const opening: Opening = given instanceof ApplicationUses ? { uses: given } : (given ?? {});
    const sharing = opening.sharing ?? modules.readings.sharing;
    this.#application = new ApplicationModules(roots, (files) => this.#reached(files, followAll));
    this.#session = sharing.open(modules, {
      application: this.#application,
      builds: (file) => this.#reachingOf(file).imported.builder !== undefined,
      commits: (node, target) => this.#commitsTo(node, target),
      edges: (file) => this.#reachingOf(file).reached,
      evaluated: (files) => this.#reached(files, followServerCalls),
      follows: followServerCalls,
      known: (specifier, name, file) => this.#knownAs(specifier, name, file),
      named,
      own: (file) => this.#ownOf(file),
      uses: opening.uses,
    });
  }

  /**
   * The name a write at `node` keeps between calls (`SharingSession.keptAt`), as a reason says it
   * (`keptFactOf`) — but a call of a method of the application's Drizzle of its database
   * (`#commits`): a commit the authority tracks.
   */
  #keptAt(node: Node): KeptFact | undefined {
    const kept = this.#session.keptAt(node);
    if (kept === undefined) {
      return undefined;
    }
    return this.#commits(node, kept.name)
      ? undefined
      : keptFactOf(kept, (file) => this.#modules.nameOf(file));
  }

  /**
   * Whether a write at `node` through `root` is a commit the authority tracks: a call of a method of
   * a name the file holds the application's Drizzle of the database by, `orm.delete(todos)`
   * (`clientNames`) — the name as the module binds it, not one a scope around the write declares
   * again (`readsTopLevel`).
   */
  #commits(node: Node, root: Identifier): boolean {
    return (
      readsTopLevel(root) &&
      this.#session.clientsOf(node.getSourceFile()).has(root.text) &&
      callsMethodOf(node, root)
    );
  }

  /**
   * Whether a write at `node` of `target` commits to the application's database: through a name the
   * file holds its Drizzle by (`#commits`).
   */
  #commitsTo(node: Node, target: Expression): boolean {
    const root = rootOf(target);
    return root !== undefined && this.#commits(node, root);
  }

  /** The first use of the application's database `file` makes (`databaseUseIn`). */
  #useOf(file: string): string | undefined {
    const { database } = this.#session;
    if (database !== undefined && !this.#uses.has(file)) {
      const { sourceFile } = this.#modules.parse(file, false);
      this.#uses.set(
        file,
        databaseUseIn(sourceFile, {
          database,
          handles: this.#session.handlesOf(sourceFile),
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
   * alone, as a walk of the modules the application runs reads them (`writtenIn`) — and, of the
   * operations' modules it may call, of its reads of them (`SharingSession.operationsOf`).
   */
  #reachingOf(file: string): Reaching {
    const known = this.#reaching.get(file);
    if (known !== undefined) {
      return known;
    }
    const { sourceFile } = this.#modules.parse(file, false);
    const summary = this.#modules.summaryOf(sourceFile);
    // Its imports and re-exports, then what it loads by a literal `import()`: as `importsOf` lists
    // them, read of its summary.
    const edges = [...summary.imports, ...summary.loads];
    // Of a library it imports, a reason names the module that does, and whether the browser runs
    // that module's code too (`LibraryRead`).
    const importer = {
      client: summary.directive === 'use client',
      file,
      module: this.#modules.nameOf(file),
    };
    let facts: Facts = {};
    const reached: Edge[] = [];
    for (const imported of edges) {
      facts = mergedFacts(facts, importedFacts(imported));
      const target = this.#modules.targetOf(imported.specifier, file);
      if (target.file !== undefined) {
        reached.push({ file: target.file, kind: target.kind, value: imported.names.length > 0 });
      } else if (isLibrary(imported.specifier, target.kind)) {
        const read = { ...imported, importer };
        facts = mergedFacts(
          facts,
          this.#libraryOf(read, file, () => this.#isEmitted(file)),
        );
      } else if (isPlatformModule(imported.specifier)) {
        facts = mergedFacts(facts, { untracked: imported.specifier });
      }
    }
    // What it loads by `require` it reaches where the module is the application's, of no fact: its
    // `require` is one already, of what nothing tracks (`untrackedAt`).
    for (const specifier of summary.required) {
      const target = this.#modules.targetOf(specifier, file);
      if (target.file !== undefined) {
        reached.push({ file: target.file, kind: target.kind, value: true });
      }
    }
    // An operation's module it may call, by itself or through a module that exports it again.
    for (const [called, calls] of this.#session.operationsOf(file, sourceFile)) {
      reached.push({ calls, file: called, kind: 'operations', value: true });
    }
    const reaching = { imported: facts, reached };
    this.#reaching.set(file, reaching);
    return reaching;
  }

  /**
   * What `file` holds itself: what its imports make of facts (`#reachingOf`), and what its code
   * reads that nothing tracks or keeps between calls, read whole — but, of what nothing tracks, the
   * functions a column builder runs on a write alone (`untrackedIn`), whose writes are read still.
   */
  #ownOf(file: string): Facts {
    const known = this.#own.get(file);
    if (known !== undefined) {
      return known;
    }
    const { sourceFile } = this.#modules.parse(file, false);
    const untracked = this.untrackedIn([sourceFile]) ?? unnamedLoadIn(sourceFile);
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
   * (`renderTimeOf`): a library or a module of the platform's it imports; what it reads that
   * nothing tracks outside what no render runs (`SharingSession.runsUnrendered`) — an event's
   * handler, an effect's callback, a Server Function; and what it keeps between calls outside what
   * the server never runs (`SharingSession.runsOffServer`), as a Server Function's write is kept for
   * the next request's render.
   */
  #renderedOf(file: string): Facts {
    let facts = this.#rendered.get(file);
    if (facts === undefined) {
      const { sourceFile } = this.#modules.parse(file, false);
      const unrendered = this.#session.runsUnrendered;
      const untracked =
        firstIn([sourceFile], (node) => this.#untrackedAt(node), unrendered) ??
        unnamedLoadIn(sourceFile, unrendered);
      const skips = this.#session.runsOffServer;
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
   * The first name `file` holds state by, of what its summary says may hold it (`stateAmong`,
   * `ModuleSummary.state`) — but the application's database, which the authority tracks, by a
   * name the file holds it by or a table of it (`const todos = db.todos`) — read once; of a module
   * no script is, a JSON document's object (`documentStateIn`).
   */
  #stateOf(file: string): string | undefined {
    if (!this.#states.has(file)) {
      let held = documentStateIn(file);
      if (isScript(file)) {
        const { sourceFile } = this.#modules.parse(file, false);
        held = stateAmong(this.#modules.summaryOf(sourceFile).state, {
          built: (name) => this.#session.built(file, name),
          handles: this.#session.handlesOf(sourceFile),
          makes: (name) => this.#session.makes(file, name),
        });
      }
      this.#states.set(file, held);
    }
    return this.#states.get(file);
  }

  /**
   * The first name a module of `files`, or one no script is that a script of them imports — a JSON
   * document — holds state by (`#stateOf`), with the module's file.
   */
  #stateIn(files: Iterable<string>): ChildFacts['state'] {
    for (const file of files) {
      const reached = isScript(file) ? this.#reachingOf(file).reached : [];
      const held = reached.flatMap((next) => (isScript(next.file) ? [] : [next.file]));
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
      const { kept } = this.#ownOf(file);
      if (kept !== undefined) {
        return kept;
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
          follow(next.kind, next.calls !== undefined) &&
          isScript(next.file) &&
          !seen.has(next.file)
        ) {
          queue.push(next.file);
        }
      }
    }
    return seen;
  }

  /** Whether the compile writes a copy of `file`, whose imports its output loads: a component, a hook's module. */
  #isEmitted(file: string): boolean {
    const kind = this.#modules.kindOf(file);
    return kind === 'component' || kind === 'hooks';
  }

  /**
   * Each place the package `name` may be loaded from by what the file `from` imports, the one its
   * code is loaded from first: the compile's output, where `emitted` says it writes that code
   * there, and else the file itself; and the other, where it is installed somewhere else.
   */
  #placesOf(name: string, from: string, emitted: () => boolean): readonly PackagePlace[] {
    const source = this.#modules.installedAt(name, from);
    const output = this.#modules.outputPlace();
    const written = output === undefined ? undefined : this.#modules.installedAt(name, output);
    // One place, or none installed in either: the file's own.
    if (output === undefined || source?.manifest === written?.manifest) {
      return [{ installed: source, loads: true, output: false }];
    }
    const loads = emitted();
    const places: readonly PackagePlace[] = [
      { installed: written, loads, output: true },
      { installed: source, loads: !loads, output: false },
    ];
    return loads ? places : places.toReversed();
  }

  /** Why what is installed where the code of `from` loads a listed module is none the list read. */
  #refusalOf(
    entry: KnownModule,
    from: string,
    emitted: () => boolean,
  ): ReturnType<typeof installedRefusal> {
    const places = this.#placesOf(entry.package, from, emitted);
    return installedRefusal(entry, places, (name, owner) =>
      this.#modules.dependencyOf(name, owner),
    );
  }

  /**
   * What the export `name` of `specifier`, as `file` imports it, is by the list of known exports
   * (`SharingContext.known`): read of what is installed for that file itself, as it may be a module
   * whose imports no judgement reads, another route's, which hands on what this one reads.
   */
  #knownAs(specifier: string, name: string, file: string): KnownKind | undefined {
    const entry = knownOf({ names: [name], specifier })?.entry;
    const isRead =
      entry !== undefined &&
      this.#refusalOf(entry, file, () => this.#isEmitted(file)) === undefined;
    return isRead ? kindOf(entry, name) : undefined;
  }

  /**
   * What a library read of the file `from` makes of facts (`read`): none where the list of known
   * exports takes it (`known-reads.ts`) — each name it reads listed, and what is installed in each
   * place its code may load the package from (`#placesOf`) the entry's, of a patch of the minor
   * read — and else a library read, as it was, with why where the list names its module.
   */
  #libraryOf(read: LibraryRead, from: string, emitted: () => boolean): Facts {
    const known = knownOf(read);
    if (known === undefined) {
      return libraryFact(read);
    }
    const refusal = known.refusal ?? this.#refusalOf(known.entry, from, emitted);
    return refusal === undefined ? {} : libraryFact({ ...read, known: refusal });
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
        // A component's imports, and a guard's, are written into the compile's output.
        const from = binding.module.declaration.getSourceFile().fileName;
        const read = { names: [name], specifier };
        facts = mergedFacts(
          facts,
          this.#libraryOf(read, from, () => true),
        );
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

  /**
   * What `files`, modules of the application's, and every module they reach through `follow`, hold,
   * a builder of Drizzle's among them (`Facts.builder`) — of `imported`, what they import alone
   * (`#reachingOf`): what reads the request or its query, which no code but an import says, without
   * reading each module's code whole (`#ownOf`).
   */
  #factsOf(files: Iterable<string>, follow: Follow, imported = false): Facts {
    let facts: Facts = {};
    for (const file of this.#reached(files, follow)) {
      const own = imported ? this.#reachingOf(file).imported : this.#ownOf(file);
      facts = mergedFacts(facts, own);
    }
    return facts;
  }

  #untrackedAt(node: Node): string | undefined {
    return this.#session.untrackedAt(node);
  }

  /**
   * The first module `files` reach — any of the application's, an operation's where its importer
   * may call it (`followStateReads`) — that holds a name another module writes between calls
   * through its import of it (`writtenAcross`), of the modules `roots` — every file the application
   * runs — reach: read once, of the roots the compile gave, or else the first call's
   * (`ApplicationModules`). A name the code shows comes before the module as a whole (`*`), which
   * is what a write the walk cannot read may reach; a global a module may write (`global`), found
   * after the module as a whole, does not.
   */
  writtenIn(files: Iterable<string>, roots: Iterable<string>): Written | undefined {
    if (this.#written === undefined) {
      // The importers of an export are read among every module the application runs.
      const reached = this.#application.of(roots);
      this.#written = this.#session.writes(reached, reached);
    }
    const writes = this.#written;
    return namedFirst(this.#reached(files, followStateReads), (file) => {
      // A module no script is, which a script imports — a JSON document — holds what is written of
      // it as a script does, though nothing reads on through it.
      const held = this.#reachingOf(file).reached.flatMap((next) =>
        isScript(next.file) ? [] : [next.file],
      );
      return writes.firstIn([file, ...held]);
    });
  }

  /**
   * The first value the modules `files` reach hold (`writtenIn`) that a module they do not reach
   * writes as it loads (`SharingSession.writes`): what `files` reach is what the route reads, and
   * what loads with it — an operation's module among it where its importer may call it.
   */
  loadWrittenIn(files: Iterable<string>, roots: Iterable<string>): Written | undefined {
    this.#written ??= this.#session.writes(this.#application.of(roots));
    return this.#written.loadedIn(this.#reached(files, followStateReads));
  }

  /**
   * The first name among `nodes` that the code holds once and a function of it writes each time
   * it is called — assigns, changes in place, or calls a method of that writes through `this` — of
   * what runs, as `firstIn` reads it: what the code keeps between calls; none the database commits.
   */
  untrackedIn(nodes: readonly Node[], outsideFunctions = false): string | undefined {
    return this.#session.untrackedIn(nodes, outsideFunctions);
  }

  keptIn(nodes: readonly Node[], outsideFunctions = false): KeptFact | undefined {
    return firstIn(
      nodes,
      (node) => this.#keptAt(node),
      outsideFunctions ? this.#session.runsOffServer : WHOLE,
    );
  }

  /**
   * What `files`, modules of the application's, and every module they reach through `follow`, hold,
   * as what Next.js renders is judged: a builder of Drizzle's a library (`asRendered`) — of
   * `imported`, what they import alone (`#factsOf`).
   */
  facts(files: Iterable<string>, follow: Follow, imported = false): Facts {
    return asRendered(this.#factsOf(files, follow, imported));
  }

  /**
   * What the code that reads `bindings` — the imports a component's server part or a guard reads,
   * which the authority evaluates — reaches: what they import (`#boundOf`), and through the
   * application's modules they import, what they hold — and, beside a builder of Drizzle's, what
   * those modules run as they load (`ModulesAtLoad`) — no builder (`asEvaluated`).
   */
  bindingFacts(bindings: readonly ImportBinding[]): Facts {
    const { facts, files } = this.#boundOf(bindings, followServer);
    const held = mergedFacts(facts, this.#factsOf(files, followServer));
    const beside = held.builder !== undefined || this.#session.databaseBuilds();
    const atLoad = beside ? this.#session.atLoadIn(files) : undefined;
    return asEvaluated(atLoad === undefined ? held : { ...held, atLoad });
  }

  /**
   * The first operation the code that reads `bindings` — the imports a component's server part or a
   * guard reads — may call as the authority runs it, with what is found past the call
   * (`PastCalls.first`): of `own`, the file that holds the code, of `within` alone — a guard's
   * statements; a component's parts, its browser part outside the functions it holds — and of the
   * modules the bindings reach. Past it, a builder of Drizzle's is read as the side's facts are
   * (`bindingFacts`), and what the modules there run as they load beside one, the party's or theirs
   * (`ModulesAtLoad.pastCall`): the party's own reading reads no module its own code calls.
   */
  calledBy(
    own: string,
    bindings: readonly ImportBinding[],
    within: Within & { readonly sourceFile: SourceFile },
  ): Called | undefined {
    const { facts, files } = this.#boundOf(bindings, followServer);
    const base = this.#reached(files, followServer);
    const builder = facts.builder ?? this.#factsOf(files, followServer, true).builder;
    const reading = { builder: builder !== undefined, read: asEvaluated };
    const calls = this.#session.operationsOf(own, within.sourceFile, within);
    return this.#session.calledPast(base, reading, calls);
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
   * the reactive components its modules import. And, of a shell's judgement (`shell`), a name a
   * module holds a value by that its code writes (`SharingSession.heldIn`), of every module `roots`
   * reach.
   */
  childFacts(
    server: readonly ImportBinding[],
    rendered: readonly ImportBinding[],
    roots: readonly string[],
    shell = false,
  ): ChildFacts {
    // From what the server part binds — an action it hands on is no call of it — through every
    // module a helper may call as the authority renders: an operation's, a Client Component's too.
    const ran = this.#reached(this.#boundOf(server, followServer).files, followRendered);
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
    const held = this.#session.heldIn(
      [...ran, ...renders],
      () => this.#application.of(roots),
      shell,
    );
    return {
      cached,
      ...(kept !== undefined && { kept }),
      ...(held !== undefined && { held }),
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
   * it renders it (`followRenderedCode`) and through the operations that code may call
   * (`followRenderedCalls`), which the authority's evaluation alone answers; and the first
   * operation it, or a module that runs where it runs, may call, with what is found past the call
   * (`Facts.called`).
   */
  renderedFacts(file: string): Facts {
    const { request } = this.facts([file], followRendered, true);
    const { query } = this.facts([file], followAll, true);
    const served = mergedFacts(this.facts([file], followServer), this.#clientFacts([file]));
    const database = this.#useIn(this.#reached([file], followRenderedCalls));
    const base = this.#reached([file], followServer);
    const called = this.#session.calledPast(base, { read: asRendered });
    return {
      ...served,
      ...(called !== undefined && { called }),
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
