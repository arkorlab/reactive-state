import type { SourceFile } from 'typescript/ast';

import { exportsOf, starredOf, writesCommonJS } from './closed-exports.ts';
import { calledIn, namedBy, type Operation } from './closed-operation-calls.ts';
import type { ModuleKind } from './modules.ts';
import { type Imported, importsIn } from './read-declarations.ts';
import type { SharingSession, Within } from './readings.ts';
import { isScript } from './typescript.ts';

/**
 * Which of the `'use server'` modules a module of the application's may call as it runs
 * (`SharingSession.operationsOf`), for what a route's judgement finds past such a call
 * (`operation-past.ts`, `reach.ts`): an action handed to a form runs when a person's action calls
 * it, for that person's session, and brings nothing of its module to a render; a module that calls
 * an operation as it renders runs it there, and what the operation's module holds, reads or runs as
 * it loads is the render's. Read off the syntax of the modules alone, by a closed rule: a read of
 * an operation it imports that is no handing on (`closed-operation-calls.ts`), and what an import
 * of a module of no directive names, through the exports of such modules — what each exports again
 * by name, `export { track } from`, or as its default, `export default track`; and the modules it
 * exports whole, `export * from`, under the names their own exports tell — through `BARRELS.deep`
 * modules of no directive at most. An operations module that exports a module whole is taken to
 * export any name. A `'use client'` module and a module of custom hooks call none: React refuses an
 * operation called as the server first renders one, and in the browser a call is a request of its
 * own; what a helper runs of a `'use client'` module where the authority evaluates it, its
 * judgement does not read at all (the package README's known limit). Of the code of a browser part,
 * it skips what runs elsewhere than as the part renders (`closed-rendered.ts`). What a module that
 * may export by CommonJS (`writesCommonJS`) exports is not read: whatever name is asked of it, it
 * may be any operation of any module it imports or loads (`OperationReading.loadedBy`), each of
 * them whole, and an operations module of that kind is taken to export any name.
 */

/** What the rule reads the application's modules by. */
interface OperationReading {
  /** The parse of `file`. */
  readonly parse: (file: string) => SourceFile;
  /** What module `file` is, by its directive. */
  readonly kindOf: (file: string) => ModuleKind;
  /** The module of the application's `specifier` names from `from`; none of a package's. */
  readonly targetOf: (specifier: string, from: string) => string | undefined;
  /** The modules `file` imports, exports again or loads by a literal as it runs, by the specifiers. */
  readonly loadedBy: (file: string) => readonly string[];
}

/**
 * What a module exports: every name; those of another module's, by what they are there; and the
 * modules it exports whole.
 */
interface Exporting {
  readonly names: ReadonlySet<string>;
  readonly again: ReadonlyMap<string, Imported>;
  readonly starred: readonly string[];
  /** Whether it may export by CommonJS (`writesCommonJS`): any name, of what it loads. */
  readonly commonJS: boolean;
}

/**
 * What the modules a module exports whole export, as far as their names tell it: by each name, the
 * modules that export it; and the modules whose names tell nothing (`open`).
 */
interface Starred {
  readonly named: Map<string, string[]>;
  readonly open: string[];
}

/** How a module whole is named, as an import's and an export's name is. */
const WHOLE = '*';

/** How a module's default export is named: the one export `export * from` exports none of. */
const DEFAULT = 'default';

/** The kinds of module that mark no call: the browser's, of which a render runs no operation. */
const BROWSER: ReadonlySet<ModuleKind> = new Set(['client', 'hooks']);

/**
 * How many modules that export an operation again a read is followed through: past it, the read is
 * taken for no operation's.
 */
const BARRELS = { deep: 8 } as const;

/**
 * What `sourceFile` exports (`Exporting`): of another module's, what it exports from it, and what
 * it imports and exports by name or as its default — a default by the import its value names.
 */
function exportingOf(sourceFile: SourceFile): Exporting {
  const names = new Set<string>();
  const again = new Map<string, Imported>();
  const imports = importsIn(sourceFile);
  const exports = sourceFile.statements.flatMap((statement) => exportsOf(statement));
  for (const exported of exports) {
    names.add(exported.name);
    const { local, value } = exported;
    const own =
      local === undefined && value !== undefined
        ? namedBy(value, imports)
        : imports.get(local ?? '');
    const imported = exported.imported ?? own;
    if (imported !== undefined && !again.has(exported.name)) {
      again.set(exported.name, imported);
    }
  }
  return { again, commonJS: writesCommonJS(sourceFile), names, starred: starredOf(sourceFile) };
}

/** Adds `target` to `stars`: under each of `names`, or, where they tell nothing, as `open`. */
function addStar(stars: Starred, target: string, names: Iterable<string> | undefined): void {
  if (names === undefined) {
    stars.open.push(target);
    return;
  }
  for (const name of names) {
    const exporting = stars.named.get(name);
    if (exporting === undefined) {
      stars.named.set(name, [target]);
    } else {
      exporting.push(target);
    }
  }
}

/** The operations each module of the application's may call, each module's exports read once. */
class ClosedOperations {
  readonly #reading: OperationReading;
  /** What each module exports (`exportingOf`), read once. */
  readonly #exporting = new Map<string, Exporting>();
  /** The operations each export of each module names (`#operationsOf`), read once. */
  readonly #operations = new Map<string, readonly Operation[]>();
  /** What the modules each module exports whole export (`#starsOf`), read once. */
  readonly #stars = new Map<string, Starred>();
  /** The modules whose `#starsOf` is being read: one that exports itself whole, through others. */
  readonly #pending = new Set<string>();

  constructor(reading: OperationReading) {
    this.#reading = reading;
  }

  #exportingOf(file: string): Exporting {
    let exporting = this.#exporting.get(file);
    if (exporting === undefined) {
      exporting = exportingOf(this.#reading.parse(file));
      this.#exporting.set(file, exporting);
    }
    return exporting;
  }

  /** The module `specifier` names from `from`, where it is a script of the application's. */
  #targetOf(specifier: string, from: string): string | undefined {
    const target = this.#reading.targetOf(specifier, from);
    return target !== undefined && isScript(target) ? target : undefined;
  }

  /**
   * The names `target`, a module another exports whole, exports, where its syntax tells them all:
   * its own, and those of the modules it exports whole in turn, `deep` modules on at most. None
   * where it does not — a module that may export by CommonJS; an operations module that exports a
   * module whole; a module being read, or past `deep`; one a module of which tells none.
   */
  #namesOf(target: string, deep: number): Iterable<string> | undefined {
    const { commonJS, names, starred } = this.#exportingOf(target);
    if (commonJS) {
      return undefined;
    }
    if (starred.length === 0) {
      return names;
    }
    if (deep === 0 || this.#pending.has(target) || this.#reading.kindOf(target) === 'operations') {
      return undefined;
    }
    const through = this.#starsOf(target, deep - 1);
    if (through.open.length > 0) {
      return undefined;
    }
    const all = new Set(names);
    for (const name of through.named.keys()) {
      all.add(name);
    }
    return all;
  }

  /** What the modules `file` exports whole export (`Starred`), each of them read once. */
  #starsOf(file: string, deep: number): Starred {
    const known = this.#stars.get(file);
    if (known !== undefined) {
      return known;
    }
    const stars: Starred = { named: new Map(), open: [] };
    this.#pending.add(file);
    for (const specifier of this.#exportingOf(file).starred) {
      const target = this.#targetOf(specifier, file);
      if (target !== undefined) {
        addStar(stars, target, this.#namesOf(target, deep));
      }
    }
    this.#pending.delete(file);
    this.#stars.set(file, stars);
    return stars;
  }

  /**
   * Where `file`, a module of no directive, has its export `name` of, each by the module and the
   * name there: what it exports again under the name; else, where it exports the name of its own,
   * nowhere; else the modules it exports whole that may export the name, none of `default`. Of `*`,
   * all it exports again and whole. Of a module that may export by CommonJS, whatever the name, every
   * module it loads, whole.
   */
  #through(file: string, name: string): readonly Operation[] {
    const { again, commonJS, names, starred } = this.#exportingOf(file);
    if (commonJS) {
      return this.#targetsOf(
        this.#reading.loadedBy(file).map((specifier) => ({ name: WHOLE, specifier })),
        file,
      );
    }
    const named = again.get(name);
    if (name !== WHOLE && named === undefined) {
      if (name === DEFAULT || names.has(name)) {
        return [];
      }
      const stars = this.#starsOf(file, BARRELS.deep);
      const targets = [...(stars.named.get(name) ?? []), ...stars.open];
      return targets.map((target) => ({ file: target, name }));
    }
    const steps =
      named === undefined
        ? [...again.values(), ...starred.map((specifier) => ({ name, specifier }))]
        : [named];
    return this.#targetsOf(steps, file);
  }

  /** What each of `steps` names, imported by `from`, where its module is a script of the application's. */
  #targetsOf(steps: readonly Imported[], from: string): readonly Operation[] {
    return steps.flatMap((step) => {
      const target = this.#targetOf(step.specifier, from);
      // A module exported whole under a name is that module, whatever was asked of the name.
      return target === undefined ? [] : [{ file: target, name: step.name }];
    });
  }

  /**
   * The module the export `name` of `file` is, whole — `actions` of `export * as actions from
   * 'x'` — through modules of no directive that export the name again: none where it is no module
   * whole, nor where one of them may export by CommonJS, of which no name tells what it is.
   */
  #namespaceOf(file: string, name: string): string | undefined {
    const asked = new Set<string>();
    let level: readonly Operation[] = [{ file, name }];
    for (let depth = 0; depth <= BARRELS.deep && level.length > 0; depth += 1) {
      const next: Operation[] = [];
      for (const each of level) {
        if (asked.has(each.file) || this.#reading.kindOf(each.file) === 'operations') {
          continue;
        }
        if (this.#exportingOf(each.file).commonJS) {
          return undefined;
        }
        asked.add(each.file);
        const steps = this.#through(each.file, each.name);
        const whole = steps.find((step) => step.name === WHOLE);
        if (whole !== undefined) {
          return whole.file;
        }
        next.push(...steps);
      }
      level = next;
    }
    return undefined;
  }

  /**
   * Whether `file`, an operations module, exports `name`: by it, whole, or with all of a module — or
   * by CommonJS, as it may.
   */
  #exports(file: string, name: string): boolean {
    const { commonJS, names, starred } = this.#exportingOf(file);
    return name === WHOLE || names.has(name) || starred.length > 0 || commonJS;
  }

  /**
   * The operations the export `name` of `file` is: `file`'s own where it is a `'use server'`
   * module that exports it, else those a module of no directive exports again under the name,
   * through such modules in turn.
   */
  #operationsOf(file: string, name: string): readonly Operation[] {
    const key = `${name}\n${file}`;
    const known = this.#operations.get(key);
    if (known !== undefined) {
      return known;
    }
    const found: Operation[] = [];
    const asked = new Set<string>();
    let level: readonly Operation[] = [{ file, name }];
    for (let depth = 0; depth <= BARRELS.deep && level.length > 0; depth += 1) {
      const next: Operation[] = [];
      for (const each of level) {
        const again = `${each.name}\n${each.file}`;
        if (asked.has(again)) {
          continue;
        }
        asked.add(again);
        if (this.#reading.kindOf(each.file) !== 'operations') {
          next.push(...this.#through(each.file, each.name));
        } else if (this.#exports(each.file, each.name)) {
          found.push(each);
        }
      }
      level = next;
    }
    this.#operations.set(key, found);
    return found;
  }

  /**
   * The operations modules `file` may call, by file (`calledIn`); none of the browser's
   * (`BROWSER`).
   */
  of(file: string, sourceFile: SourceFile, within?: Within): ReadonlyMap<string, string> {
    const kind = this.#reading.kindOf(file);
    if (BROWSER.has(kind)) {
      return new Map();
    }
    return calledIn(
      sourceFile,
      {
        exports: kind === 'operations',
        memberOf: (specifier, name, member) => {
          const target = this.#targetOf(specifier, file);
          const whole = target === undefined ? undefined : this.#namespaceOf(target, name);
          return whole === undefined ? undefined : this.#operationsOf(whole, member);
        },
        operationsOf: (specifier, name) => {
          const target = this.#targetOf(specifier, file);
          return target === undefined ? [] : this.#operationsOf(target, name);
        },
      },
      within,
    );
  }
}

/** The operations modules a module may call (`SharingSession.operationsOf`), of `reading`. */
export function closedOperations(reading: OperationReading): SharingSession['operationsOf'] {
  const operations = new ClosedOperations(reading);
  return (file, sourceFile, within) => operations.of(file, sourceFile, within);
}
