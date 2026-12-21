import type { SourceFile } from 'typescript/ast';

import { REMEDIES } from './closed-at-load-calls.ts';
import type { Reaches } from './closed-at-load-values.ts';
import { foundAtLoad } from './closed-at-load.ts';
import type { Modules } from './modules.ts';
import { isScript } from './typescript.ts';

/**
 * What the application's modules run as they load, beside a builder of Drizzle's
 * (`closed-at-load.ts` says of one): which of them are apart — reach neither the database's module
 * nor a builder — read of all a module reaches at once, so that each is read once however many
 * import it, and an apart one's own code not at all; and which are read. Those are what a route
 * reaches, and the database's module with what it reaches (`firstIn`); and the modules past a call
 * of a server operation that a route's own code makes, which its imports do not reach (`pastCall`).
 */

/** What the compile's reach answers of the application's modules. */
interface ModuleReach {
  /**
   * The application's modules `file` imports or loads by name, each with whether it imports a value
   * of it, apart from the module's own run as it loads.
   */
  readonly imports: (file: string) => Iterable<{ readonly file: string; readonly value: boolean }>;
  /**
   * The application's modules `files` reach as the authority evaluates them, `files` among them:
   * an operation's module too, where its importer may call it (`closed-operations.ts`).
   */
  readonly reached: (files: Iterable<string>) => Iterable<string>;
  /** Whether `file` imports one of Drizzle's builders itself. */
  readonly builds: (file: string) => boolean;
  /** Whether the database's module, or a module it reaches, imports one (`closed-database.ts`). */
  readonly databaseBuilds: () => boolean;
  /** Whether `file` holds by `name` what a builder made (`closed-database.ts`). */
  readonly built: (file: string, name: string) => boolean;
  /** The names `sourceFile` holds the database by (`databaseNames`). */
  readonly handles: (sourceFile: SourceFile) => ReadonlySet<string>;
  /** The database's module, where the compile names one it resolves. */
  readonly database: string | undefined;
}

/** What a module reaches by the values it imports: the database's module, a builder, or neither. */
type Reaching = Exclude<Reaches, 'itself'>;

/** The more of two a module reaches (`Reaching`): the database's module, then a builder. */
function more(one: Reaching, other: Reaching | undefined): Reaching {
  if (one === 'database' || other === 'database') {
    return 'database';
  }
  return one === 'builder' || other === 'builder' ? 'builder' : 'neither';
}

/** What the application's modules run as they load that counts, each read once, as it is asked. */
export class ModulesAtLoad {
  readonly #modules: Pick<Modules, 'parse' | 'targetOf'>;
  readonly #reach: ModuleReach;
  readonly #reaching = new Map<string, Reaching>();
  readonly #counts = new Map<string, string | undefined>();
  /** What the database's module, and what it reaches, run as they load that counts, read once. */
  #ofDatabase: { readonly counts: string | undefined } | undefined;

  constructor(modules: Pick<Modules, 'parse' | 'targetOf'>, reach: ModuleReach) {
    this.#modules = modules;
    this.#reach = reach;
  }
  /** The application's modules `file` imports values of or loads by name, of the scripts alone. */
  #importsOf(file: string): readonly string[] {
    return [...this.#reach.imports(file)]
      .filter((each) => each.value && isScript(each.file))
      .map((each) => each.file);
  }

  /**
   * The modules `file` reaches that are not read yet (`#reachingOf`), itself among them, in order.
   */
  #unread(file: string): readonly string[] {
    const found: string[] = [];
    const queue: string[] = [];
    const seen = new Set([file]);
    for (let each = file as string | undefined; each !== undefined; each = queue.shift()) {
      found.push(each);
      for (const next of this.#importsOf(each)) {
        if (!seen.has(next) && !this.#reaching.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return found;
  }

  /**
   * What each of `files`, modules not read yet, reaches itself — the database's module, a builder,
   * what a module read before reaches — and which of them imports each.
   */
  #ownOf(files: readonly string[]): ReadonlyMap<string, readonly string[]> {
    const unread = new Set(files);
    const importers = new Map<string, string[]>();
    for (const each of files) {
      let own: Reaching = each === this.#reach.database ? 'database' : 'neither';
      own = more(own, this.#reach.builds(each) ? 'builder' : 'neither');
      for (const next of this.#importsOf(each)) {
        if (unread.has(next)) {
          const of = importers.get(next) ?? [];
          of.push(each);
          importers.set(next, of);
        } else {
          own = more(own, this.#reaching.get(next));
        }
      }
      this.#reaching.set(each, own);
    }
    return importers;
  }

  /**
   * What `file` reaches (`Reaching`), read of every module it reaches not read before at once
   * (`#unread`): what each reaches itself (`#ownOf`), then, back along the imports, what each
   * reaches through another — each module read once, however many import it.
   */
  #reachingOf(file: string): Reaching {
    const known = this.#reaching.get(file);
    if (known !== undefined) {
      return known;
    }
    const unread = this.#unread(file);
    const importers = this.#ownOf(unread);
    const pending = unread.filter((each) => this.#reaching.get(each) !== 'neither');
    for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
      const reaching = this.#reaching.get(each) ?? 'neither';
      const of = importers.get(each);
      if (of === undefined) {
        continue;
      }
      for (const importer of of) {
        const before = this.#reaching.get(importer) ?? 'neither';
        const after = more(before, reaching);
        if (after !== before) {
          this.#reaching.set(importer, after);
          pending.push(importer);
        }
      }
    }
    return this.#reaching.get(file) ?? 'neither';
  }

  /** What the module `specifier` names from `file` reaches: none of a package's. */
  #reachesOf(specifier: string, file: string): Reaches | undefined {
    const target = this.#modules.targetOf(specifier, file).file;
    if (target === undefined) {
      return undefined;
    }
    return target === this.#reach.database ? 'itself' : this.#reachingOf(target);
  }

  /** What `file` runs as it loads that counts, as a route's reason says it, read once. */
  #countsOf(file: string): string | undefined {
    if (!this.#counts.has(file)) {
      const { name, sourceFile } = this.#modules.parse(file, false);
      const found =
        this.#reachingOf(file) === 'neither'
          ? undefined
          : foundAtLoad(sourceFile, {
              built: (each) => this.#reach.built(file, each),
              handles: this.#reach.handles(sourceFile),
              reaches: (specifier) => this.#reachesOf(specifier, file),
            });
      this.#counts.set(
        file,
        found === undefined
          ? undefined
          : `\`${name}\` ${found.said} — which may make a query builder or read rows that every request would share: ${REMEDIES[found.remedy]}`,
      );
    }
    return this.#counts.get(file);
  }

  /** The first of what `files` run as they load that counts, each asked of itself. */
  #firstOf(files: Iterable<string>): string | undefined {
    for (const file of files) {
      const counts = this.#countsOf(file);
      if (counts !== undefined) {
        return counts;
      }
    }
    return undefined;
  }

  /**
   * The first of what the modules read as `files` are evaluated run as they load that counts:
   * `` `queries.ts` runs `orm.select(…)` — which may make a query builder … ``. What they reach, then
   * the database's module and what it reaches, which the authority loads to evaluate any of them.
   */
  firstIn(files: Iterable<string>): string | undefined {
    const read = new Set(this.#reach.reached(files));
    const { database } = this.#reach;
    if (database !== undefined) {
      for (const each of this.#reach.reached([database])) {
        read.add(each);
      }
    }
    return this.#firstOf(read);
  }

  /**
   * The first of what `files` — the modules found past a call an evaluation makes, which the
   * reading of the call reached already, each once — run as they load that counts, then of what
   * the database's module and what it reaches do, read once: beside a builder alone, as `firstIn`
   * is asked, where `builder` says the caller's reach holds one, or the database's module builds.
   */
  pastCall(files: Iterable<string>, builder: boolean): string | undefined {
    if (!builder && !this.#reach.databaseBuilds()) {
      return undefined;
    }
    const counts = this.#firstOf(files);
    if (counts !== undefined) {
      return counts;
    }
    const { database } = this.#reach;
    this.#ofDatabase ??= {
      counts: database === undefined ? undefined : this.#firstOf(this.#reach.reached([database])),
    };
    return this.#ofDatabase.counts;
  }
}
