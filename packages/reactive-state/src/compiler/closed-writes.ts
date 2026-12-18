import type { Expression, Node, SourceFile } from 'typescript/ast';

import { runsOffServer } from './closed-browser.ts';
import { type Carried, originsOf } from './closed-kept-carried.ts';
import type { KeptHolder } from './closed-kept-declared.ts';
import { isDrizzle, usedPerCall, type UseReading, writesAt } from './closed-kept.ts';
import { ANY_MODULE } from './closed-part-places.ts';
import { globalReadsOf, globalWritten } from './closed-writes-globals.ts';
import {
  documentsOf,
  type Holder,
  type HolderReading,
  holdersOf,
  importOf,
} from './closed-writes-holders.ts';
import { firstIn } from './first-runs.ts';
import { anyLoadIn } from './load-specifiers.ts';
import type { SharingSession, Written } from './readings.ts';
import { isScript } from './typescript.ts';

/**
 * What the modules the application runs write of what another module holds
 * (`SharingSession.writes`), by a closed rule: a write is each write in place the code makes
 * (`writesAt`, `closed-kept.ts`) — an assignment of a member, `++` and `--`, `delete`, a changing
 * method, a function of the language's that writes — of a name the writer imports from another module
 * of the application, of an alias of one within the function, or of a name its own top level gives
 * one or a part of one, `const items = data.items` (`originsOf`), of a namespace import's member —
 * `ns.X` of the export `X` — or of a global (`closed-writes-globals.ts`); and each use of a constant
 * another module writes whole, or of a document, that the rule of what a module keeps takes for none
 * that only reads (`WritesReading.keptOf`), a hand-out among them, which whoever is handed it may
 * write by later, as the writer loads too. The holder is the module that declares what the import
 * names, through what the application's modules export again (`closed-writes-holders.ts`); a global
 * is held by each module that reads it by its name. Of what runs each
 * time a function is called, a write between calls; of a module's top level, one as it loads. A
 * commit to the application's database writes none, nor does a write of the module's own value, or of
 * a local; the rule follows no call. The browser's code writes none either (`runsOffServer`): a
 * Server Function's does, which runs on the server.
 *
 * A module that loads one by a name its code computes, `` import(`@/handlers/${kind}`) ``, or by a
 * pattern, `import.meta.glob`, or that reads CommonJS's `require` otherwise than to call it, `const load
 * = require`, may load any module, one nothing else loads among them, and the rule reads neither what it
 * loads nor what that writes as it is called: it is taken to write any module there is (`anyLoadIn`,
 * `Written.possible`), whatever that holds, a function's member and a global too. A name that ends as a
 * document's does, `` `../messages/${locale}.json` ``, loads none that writes.
 */

/** What the rule reads a module by: the parses, the imports, and what it is told of Drizzle. */
export interface WritesReading extends HolderReading, UseReading {
  /** Whether a write at `node` of `target` commits to the application's database. */
  readonly commits: (node: Node, target: Expression) => boolean;
  /**
   * The constants of other modules, and the documents, that `sourceFile`'s code keeps by its uses of
   * them (`closedKept`, `closed-kept-declared.ts`), each with the use, and whether it writes in place.
   */
  readonly keptOf: (sourceFile: SourceFile) => readonly KeptHolder[];
}

/**
 * What a write writes of what another module holds: the holders, with where the code hands them on,
 * of a use that does (`Written.handedAt`); or a global's name.
 */
type Write =
  | { readonly holders: readonly Holder[]; readonly handedAt?: Node }
  | {
      /** The global's name; none of every name (`globalWritten`). */
      readonly global: string | undefined;
    };

/** One write a module's code makes of what another holds: the holders, or a global's name. */
type Found = Write & {
  /** Whether it runs each time a function is called, not as the module loads. */
  readonly perCall: boolean;
};

/** What the modules the application runs write, as the rule reads them once a session. */
interface Tables {
  /**
   * By the holder, the first write between calls of a name, a name before the whole (`*`); by
   * `ANY_MODULE`, that of a module of whatever name.
   */
  readonly between: Map<string, Written>;
  /** By the holder, each writer's first write as it loads. */
  readonly loaded: Map<string, Written[]>;
  /** By a global's name, the first module that writes it between calls. */
  readonly globals: Map<string, string>;
  /** By a global's name, each module that writes it as it loads. */
  readonly globalsLoaded: Map<string, string[]>;
  /** The modules that write every global's name, between calls and as they load. */
  readonly every: { between: string | undefined; readonly loaded: string[] };
  /** The first code by which its module may load any other (`anyLoadIn`). */
  any: Node | undefined;
}

/** How a module whole is named, as a holder's name is. */
const WHOLE = '*';

/** What each module's code writes of what another holds, read once. */
const FOUND = new WeakMap<SourceFile, readonly Found[]>();

/**
 * How the code's uses are read: of an import's value or a global's, itself or by a name the module's
 * top level gives it (`originsOf`) — none of the module's own.
 */
function usesOf(reading: WritesReading): UseReading {
  return {
    ...reading,
    asks: (carried) => originsOf(carried).length > 0,
  };
}

/** What a write of `carried`, of `file`'s code, writes of what another holds; none of a package's. */
function writeOf(carried: Carried, file: string, reading: WritesReading): Write | undefined {
  if (carried.held.kind === 'global') {
    return { global: globalWritten(carried) };
  }
  const imported = importOf(carried.name);
  if (imported === undefined) {
    return undefined;
  }
  // A member read off a namespace — the import's, or one a module exports again — is its export.
  const member = typeof carried.key === 'string' ? carried.key : undefined;
  const holders = holdersOf({ ...imported, member }, file, reading);
  return holders.length === 0 ? undefined : { holders };
}

/**
 * What the code at `node`, of `file`'s, writes in place of what another module holds, its writes
 * read as `asked` (`usesOf`).
 */
function writesOf(
  node: Node,
  file: string,
  asked: UseReading,
  reading: WritesReading,
): readonly Write[] {
  // Each value the node writes, resolved alone: a commit, or a package's value, writes none, nor
  // does a write of a name the module gives a part of the database.
  return writesAt(node, asked).flatMap((carried) => {
    const origins = reading.commits(node, carried.name) ? [] : originsOf(carried);
    return origins
      .filter((each) => each === carried || !isDrizzle(each, reading))
      .map((each) => writeOf(each, file, reading))
      .filter((each) => each !== undefined);
  });
}

/** What `file`'s code writes of what another module holds (see above), read once. */
function foundIn(file: string, reading: WritesReading): readonly Found[] {
  const sourceFile = reading.parse(file);
  let found = FOUND.get(sourceFile);
  if (found === undefined) {
    const writes: Found[] = [];
    const asked = usesOf(reading);
    firstIn(
      [sourceFile],
      (node) => {
        for (const write of writesOf(node, file, asked, reading)) {
          writes.push({ ...write, perCall: usedPerCall(node) });
        }
      },
      runsOffServer,
    );
    const kept = reading.keptOf(sourceFile).map(({ by, written, ...holder }) => {
      const handed = written ? {} : { handedAt: by };
      return { holders: [holder], perCall: true, ...handed };
    });
    found = [...writes, ...kept];
    FOUND.set(sourceFile, found);
  }
  return found;
}

/** `writer`, once, in `list` by `key` of `map`. */
function addOnce(map: Map<string, string[]>, key: string, writer: string): void {
  const writers = map.get(key) ?? [];
  if (!writers.includes(writer)) {
    map.set(key, [...writers, writer]);
  }
}

/** Of `found`, `file`'s write between calls, into `tables`: the first of each holder and name. */
function noteBetween(found: Found, file: string, tables: Tables): void {
  if ('global' in found) {
    if (found.global === undefined) {
      tables.every.between ??= file;
    } else if (!tables.globals.has(found.global)) {
      tables.globals.set(found.global, file);
    }
    return;
  }
  const handed = found.handedAt === undefined ? {} : { handedAt: found.handedAt };
  for (const { holder, name } of found.holders) {
    const known = tables.between.get(holder);
    if (known === undefined || (name !== WHOLE && known.name === WHOLE)) {
      tables.between.set(holder, { holder, name, writer: file, ...handed });
    }
  }
}

/** Of `found`, `file`'s write as it loads, into `tables`: each writer once, its first name. */
function noteLoaded(found: Found, file: string, tables: Tables): void {
  if ('global' in found) {
    if (found.global === undefined) {
      if (!tables.every.loaded.includes(file)) {
        tables.every.loaded.push(file);
      }
    } else {
      addOnce(tables.globalsLoaded, found.global, file);
    }
    return;
  }
  const handed = found.handedAt === undefined ? {} : { handedAt: found.handedAt };
  for (const { holder, name } of found.holders) {
    const writers = tables.loaded.get(holder) ?? [];
    if (writers.every((each) => each.writer !== file)) {
      tables.loaded.set(holder, [...writers, { holder, name, writer: file, ...handed }]);
    }
  }
}

/** What `files`, in their order, write (`Tables`), of each script's code. */
function tablesOf(files: readonly string[], reading: WritesReading): Tables {
  const tables: Tables = {
    any: undefined,
    between: new Map(),
    every: { between: undefined, loaded: [] },
    globals: new Map(),
    globalsLoaded: new Map(),
    loaded: new Map(),
  };
  for (const file of files) {
    if (isScript(file)) {
      tables.any ??= anyLoadIn(reading.parse(file), runsOffServer);
      for (const found of foundIn(file, reading)) {
        if (found.perCall) {
          noteBetween(found, file, tables);
        } else {
          noteLoaded(found, file, tables);
        }
      }
    }
  }
  return tables;
}

/**
 * The first global `file` reads by name whose writer `writerOf` gives: held by the module that reads
 * it.
 */
function globalIn(
  file: string,
  reading: WritesReading,
  writerOf: (name: string) => string | undefined,
): Written | undefined {
  if (!isScript(file)) {
    return undefined;
  }
  const reads = globalReadsOf(reading.parse(file));
  for (const name of reads) {
    const writer = writerOf(name);
    if (writer !== undefined) {
      return { global: name, holder: file, name, writer };
    }
  }
  return undefined;
}

/**
 * The first value a module of `files`, in their order, holds that a module writes between calls:
 * of each, a global it reads, then what it holds. Where none does, the first of them whole, of a module
 * that may load any other (`Tables.any`).
 */
function firstBetween(
  files: readonly string[],
  tables: Tables,
  reading: WritesReading,
): Written | undefined {
  const globals = tables.globals.size > 0 || tables.every.between !== undefined;
  const anywhere = tables.between.get(ANY_MODULE);
  for (const file of files) {
    const global = globals
      ? globalIn(file, reading, (name) => tables.globals.get(name) ?? tables.every.between)
      : undefined;
    const written =
      global ?? tables.between.get(file) ?? (anywhere && { ...anywhere, holder: file });
    if (written !== undefined) {
      return written;
    }
  }
  const [holder] = files;
  const { any } = tables;
  return holder === undefined || any === undefined
    ? undefined
    : { holder, name: WHOLE, possible: any, writer: any.getSourceFile().fileName };
}

/** Whether one of `holders` is a module no script is: a JSON document. */
function holdsDocuments(holders: Iterable<string>): boolean {
  for (const holder of holders) {
    if (!isScript(holder)) {
      return true;
    }
  }
  return false;
}

/**
 * The first value `reached` holds — or a document a module of it imports — that a module outside
 * it writes as it loads: of each module, what it holds, then a global it reads.
 */
function firstLoaded(
  reached: ReadonlySet<string>,
  tables: Tables,
  reading: WritesReading,
): Written | undefined {
  const documents = holdsDocuments(tables.loaded.keys());
  const globals = tables.globalsLoaded.size > 0 || tables.every.loaded.length > 0;
  const outside = (writers: readonly string[]): string | undefined =>
    writers.find((writer) => !reached.has(writer));
  for (const file of reached) {
    const holders = documents ? [file, ...documentsOf(file, reading)] : [file];
    for (const holder of holders) {
      const first = tables.loaded.get(holder)?.find((each) => !reached.has(each.writer));
      if (first !== undefined) {
        return first;
      }
    }
    const global = globals
      ? globalIn(file, reading, (name) =>
          outside([...(tables.globalsLoaded.get(name) ?? []), ...tables.every.loaded]),
        )
      : undefined;
    if (global !== undefined) {
      return global;
    }
  }
  return undefined;
}

/**
 * The closed rule's answer of what the modules `files` — every module the application runs — write
 * of what another holds (see above), read as it is first asked; `importers` is no matter to it, as
 * it follows no call.
 */
export function closedWrites(reading: WritesReading): SharingSession['writes'] {
  return (files) => {
    let tables: Tables | undefined;
    const read = (): Tables => (tables ??= tablesOf(files, reading));
    return {
      firstIn: (asked) => firstBetween(asked, read(), reading),
      loadedIn: (reached) => firstLoaded(reached, read(), reading),
    };
  };
}
