import type { Expression, Identifier, Node, SourceFile } from 'typescript/ast';

import type { ApplicationModules, ApplicationUses } from './application-modules.ts';
import type { DatabaseExport } from './database-handle.ts';
import type { KnownKind } from './known-exports.ts';
import type { ParamsConstant } from './middleware-alike.ts';
import type { ModuleKind, Modules } from './modules.ts';
import type { Called, Facts, HeldFacts, KeptKind } from './reach-facts.ts';

/**
 * What the compile asks of an application's code that its shape alone does not say, by the
 * question. The loader holds what answers (`Modules.readings`, `answering-readings.ts`), and
 * the component pipeline and the judgement of whether a route's document may be shared ask through
 * it: no module of either imports what answers. What a question takes and answers is said here,
 * or in a module the component pipeline or the judgement reads already: what answers may be any
 * code that implements these.
 */
export interface Readings {
  /** Of the application's `shared` modules. */
  readonly shared: {
    /**
     * What makes a `shared` module's code answer otherwise each time, or on each side, it runs;
     * none of a settled one.
     */
    readonly unsettledIn: (sourceFile: SourceFile) => string | undefined;
    /**
     * Whether `identifier`, an import of a shared module's, is written where it stands; a constant of
     * a component's own file is asked of too, by its name (`file-reads.ts`).
     */
    readonly isWrittenAt: (identifier: Identifier) => boolean;
  };
  /** Of what the authority starts a state of, and what a dynamic site is given. */
  readonly states: {
    /**
     * What of `value`, which the authority starts a state of, no JSON holds; none where the code
     * shows nothing. An `entry`, which a dynamic site's element is given, may be `undefined`.
     */
    readonly nonJsonIn: (value: Expression, entry: boolean) => NonJson | undefined;
  };
  /** Of what a route's code reaches, as whether its document may be shared is judged. */
  readonly sharing: {
    /**
     * The questions one judgement asks (`Reach`) of the modules `modules` parses, opened as the
     * `Reach` is made, of what `context` says of the application. What an answerer parses, and in
     * which order, is what a build id is made of.
     */
    readonly open: (modules: Modules, context: SharingContext) => SharingSession;
    /**
     * What `node` reads that nothing tracks, of its own code alone — but the functions a column
     * builder of Drizzle's runs on a write: what a statement of a route middleware is read for as
     * it is split, before any judgement opens a session.
     */
    readonly untrackedOf: (node: Node) => string | undefined;
  };
  /**
   * Of a route middleware, whose guard, the authority's, and what the host runs each bind the
   * constants and the names of the context they read: of an object or a list both bind, each holds
   * one of its own, and what one writes into its own is absent from the other's. Each answer says
   * why, in the words of what answers, which the split's refusal is (`middleware-alike.ts`).
   */
  readonly middleware: {
    /**
     * The first of `constants`, the middleware's constants of the params alone in their order, of
     * an object or a list both parts read (`readByBoth`) that the code may write; and why.
     */
    readonly writtenConstant: <T extends ParamsConstant>(
      constants: readonly T[],
      readByBoth: (constant: T) => boolean,
    ) => WrittenConstant<T> | undefined;
    /**
     * Why the code may write what `name`, a name of the context both parts bind, holds: the
     * context bound whole, its `params`, or an object or a list a default of the context's pattern
     * may make. None where it may not.
     */
    readonly writtenOf: (name: Identifier) => string | undefined;
  };
  /** Of a component's client boundary, as the compile draws it (`plan-boundary.ts`). */
  readonly boundaries: {
    /**
     * What `node` reads that nothing tracks, of itself alone — the clock, chance, a global of the
     * host's: what a plan's checks read of each node a render may skip or run again
     * (`LegalityContext.untracked`).
     */
    readonly untrackedAt: (node: Node) => string | undefined;
  };
}

/**
 * A constant both parts of a route middleware hold that the code may write, and why the split is
 * refused of it, in the words of what answers.
 */
export interface WrittenConstant<T> {
  readonly constant: T;
  readonly why: string;
}

/** What of a value no JSON holds: where the code shows it, and why no JSON holds it. */
export interface NonJson {
  readonly at: Node;
  readonly why: string;
}

/** One module of the application's another reaches, as a judgement reads it (`Reach`). */
export interface Edge {
  readonly file: string;
  readonly kind: ModuleKind;
  /** Whether a value name is supplied, apart from the module's runtime initialization. */
  readonly value: boolean;
  /** Of an operation's module the importer may call, the export it may call. */
  readonly calls?: string;
}

/** What a judgement's `Reach` says of the application as it opens its session (`open`). */
export interface SharingContext {
  /** The application's database, where the compile names one it resolves. */
  readonly named: DatabaseExport | undefined;
  /** Every module the application runs: of the roots the compile gave, or else the first ask's. */
  readonly application: ApplicationModules;
  /** The calls of each module's export in those modules, where a `Reach` shares them with another. */
  readonly uses: ApplicationUses | undefined;
  /**
   * Whether a write at `node` of `target` commits to the application's database: a call of a method
   * of a name its file holds the application's Drizzle by, `orm.delete(todos)`.
   */
  readonly commits: (node: Node, target: Expression) => boolean;
  /** Whether `file` imports one of Drizzle's builders itself. */
  readonly builds: (file: string) => boolean;
  /**
   * What the export `name` of `specifier`, as `file` imports it by its name, is by the list of
   * known exports: none of one the list does not name, or where what is installed is none it read.
   */
  readonly known: (specifier: string, name: string, file: string) => KnownKind | undefined;
  /** The application's modules `file` imports, loads, or may call as an operation's. */
  readonly edges: (file: string) => readonly Edge[];
  /**
   * The application's modules `files` reach as the authority evaluates them, `files` among them:
   * an operation's module too, where its importer may call it.
   */
  readonly evaluated: (files: Iterable<string>) => Iterable<string>;
  /** Whether what runs past a call runs a module of `kind`: where the caller runs, or `called`. */
  readonly follows: (kind: ModuleKind, called: boolean) => boolean;
  /** What `file` holds itself: what its imports make of facts, and what its code reads and keeps. */
  readonly own: (file: string) => Facts;
}

/** Some of a file's code, as the calls it may make are read of it alone. */
export interface Within {
  /** What is read whole: a guard's statements; a component's server part and its states' statements. */
  readonly nodes: readonly Node[];
  /** What is read outside the functions it holds: a component's browser part. */
  readonly rendered?: readonly Node[];
}

/** How what is found past a call is read (`SharingSession.calledPast`). */
interface PastReading {
  /** The facts as a side's are read: a builder of Drizzle's a library, or none. */
  readonly read: (facts: Facts) => Facts;
  /**
   * Of what the authority evaluates, whether the party reaches a builder of Drizzle's without any
   * call: what the modules past a call run as they load is read beside one (`Facts.atLoad`).
   */
  readonly builder?: boolean;
}

/** What a module keeps between calls, as a judgement's session finds it at a node. */
export interface KeptAt {
  /** The name it holds it by. */
  readonly name: Identifier;
  /** The code that keeps it: the write, the hand-out, or the declaration. */
  readonly at: Node;
  /** How it keeps it (`KeptKind`). */
  readonly kind: KeptKind;
}

/** A name a module holds, which code of another module writes. */
export interface Written {
  /** The module that holds it. */
  readonly holder: string;
  /** Its name there: an export's, `default`, or `*` for the module's namespace. */
  readonly name: string;
  /** The module whose code writes it. */
  readonly writer: string;
  /**
   * Where the writer hands it on, which other code may write by later: none of a write in place,
   * nor of an answerer that does not tell the two apart.
   */
  readonly handedAt?: Node;
  /**
   * Where no code shows the write, but the writer may make it: its load of a module it does not name,
   * or its read of `require` that is no call of it, by which it may load any module, the holder among
   * them, or one that writes it.
   */
  readonly possible?: Node;
  /** A process-wide native input, rather than an application module's export. */
  readonly global?: string;
}

/** What the modules the application runs write of what another module holds (`SharingSession.writes`). */
interface Writes {
  /**
   * The first value a module of `files`, in their order, holds that a module writes between calls:
   * what one request leaves there, another's reads.
   */
  readonly firstIn: (files: readonly string[]) => Written | undefined;
  /**
   * The first value `reached` — a route's files and every module they import — holds that a module
   * outside them writes as it loads.
   */
  readonly loadedIn: (reached: ReadonlySet<string>) => Written | undefined;
}

/**
 * What one judgement asks of the application's code (`Reach`), each answer of the code as the
 * session reads it.
 */
export interface SharingSession {
  /** The application's database, with every export of its module that is it and its Drizzle. */
  readonly database: DatabaseExport | undefined;
  /** The names `sourceFile` imports the application's database by, under any name. */
  readonly handlesOf: (sourceFile: SourceFile) => ReadonlySet<string>;
  /** The names `sourceFile` holds the application's Drizzle of the database by. */
  readonly clientsOf: (sourceFile: SourceFile) => ReadonlySet<string>;
  /**
   * Whether `name`, of `file`'s top level, is what a builder of Drizzle's made: no state — or,
   * where `member` is given, whether the member `member` read off it is, `name` being the whole of
   * a module.
   */
  readonly built: (file: string, name: string, member?: string) => boolean;
  /**
   * Whether `name`, of `file`'s top level — `default`, of what it exports by default — is a
   * constant of what a maker answers, React's, Next.js's or of the list of known exports: no state.
   */
  readonly makes: (file: string, name: string) => boolean;
  /**
   * The name a module holds once that `node` writes each time a function of it is called —
   * assigns, changes in place, calls a method of that writes through `this`, hands to code that may
   * write it — but through a formal every call hands the application's Drizzle: a commit; with the
   * code that keeps it and how, as a reason says it.
   */
  readonly keptAt: (node: Node) => KeptAt | undefined;
  /** What `node` reads that nothing tracks, of what the modules it imports read too. */
  readonly untrackedAt: (node: Node) => string | undefined;
  /**
   * The first read among `nodes` of an input nothing tracks (`untrackedAt`): with
   * `outsideFunctions`, outside the functions they hold; else of them whole, but the functions a
   * column builder of Drizzle's runs on a write.
   */
  readonly untrackedIn: (nodes: readonly Node[], outsideFunctions: boolean) => string | undefined;
  /**
   * Whether `node` runs in the browser alone, which the server never runs: what is read of a
   * component's browser part, and of a module of Client Components the server renders, for what the
   * code keeps between calls skips it.
   */
  readonly runsOffServer: (node: Node) => boolean;
  /**
   * Whether `node` of such code runs as no render does: in the browser alone, or as the browser calls
   * it, a Server Function's: what is read of it for an input nothing tracks skips it.
   */
  readonly runsUnrendered: (node: Node) => boolean;
  /** Whether the database's module, or a module it reaches, imports one of Drizzle's builders. */
  readonly databaseBuilds: () => boolean;
  /**
   * The first of what the modules `files` reach as the authority evaluates them run as they load
   * that can read the database or make a query builder, and what to do of it.
   */
  readonly atLoadIn: (files: Iterable<string>) => string | undefined;
  /**
   * The operations modules `file` may call, by file, each with the first export it may call of it;
   * of `within`, where given, what that code of `sourceFile` may call alone.
   */
  readonly operationsOf: (
    file: string,
    sourceFile: SourceFile,
    within?: Within,
  ) => ReadonlyMap<string, string>;
  /**
   * The first operation a module of `reached` — or the code `own` says may call it — may call past
   * which a fact is found, as `reading` reads what is found there.
   */
  readonly calledPast: (
    reached: ReadonlySet<string>,
    reading: PastReading,
    own?: ReadonlyMap<string, string>,
  ) => Called | undefined;
  /**
   * What the modules `files` — every module the application runs — write of what another holds,
   * between calls and as they load: read as it is made, the importers of an export read among
   * `importers`, where given.
   */
  readonly writes: (files: readonly string[], importers?: readonly string[]) => Writes;
  /**
   * Of a shell's judgement (`shell`), the first name a script of `files` holds a value by that its
   * code writes into or types members of, with the script's file: the classes a `this` may be of
   * read of every module the application runs (`application`). None of another judgement.
   */
  readonly heldIn: (
    files: Iterable<string>,
    application: () => readonly string[],
    shell: boolean,
  ) => HeldFacts['held'];
}
