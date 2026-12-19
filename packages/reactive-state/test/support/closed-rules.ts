import path from 'node:path';

import {
  type Expression,
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';
import type { API } from 'typescript/sync';

import { runsOffServer } from '../../src/compiler/closed-browser.ts';
import { closedKept } from '../../src/compiler/closed-kept-declared.ts';
import type { KeptReading } from '../../src/compiler/closed-kept.ts';
import { closedWrites, type WritesReading } from '../../src/compiler/closed-writes.ts';
import { firstIn } from '../../src/compiler/first-runs.ts';
import { KNOWN_EXPORTS } from '../../src/compiler/known-exports.ts';
import { stateHoldersOf } from '../../src/compiler/module-state.ts';
import type { SharingSession } from '../../src/compiler/readings.ts';
import { isScript, parseModule } from '../../src/compiler/typescript.ts';

/**
 * The closed rules of what a module keeps between calls and of what one writes of another's
 * (`closed-kept-declared.ts`, `closed-writes.ts`), over the modules a row writes, parsed as the
 * compile parses them: `/app/<name>`, each importing the others by `./<name>`; a specifier of no such
 * module is a package's. Of Drizzle, the rules are told that `todos`, `todoRelations`, `COUNTED`
 * and `ID` are what a builder made, by their names or as members read off a module's whole, that
 * `db` is the application's database and that `orm` holds its Drizzle, whose call of a method is a
 * commit; and of the list of known exports (`known-exports.ts`), that each is installed at the
 * version read but where a module of a name that starts with `unread` imports it.
 */

/** The modules of a row, by their names under `/app`. */
export type Sources = Readonly<Record<string, string>>;

/** What the rules are told of Drizzle, and of the list of known exports. */
const LIBRARIES: KeptReading = {
  built: (_file, name, member = name) =>
    ['COUNTED', 'ID', 'todoRelations', 'todos'].includes(member),
  clientsOf: () => new Set(['orm']),
  handlesOf: () => new Set(['db']),
  known: (specifier, name, file) => {
    return path.basename(file).startsWith('unread')
      ? undefined
      : KNOWN_EXPORTS.get(specifier)?.exports[name];
  },
};

/** Whether a write at `node` of `target` commits: a call of a method of `orm`. */
function commits(node: Node, target: Expression): boolean {
  return (
    isCallExpression(node) &&
    isPropertyAccessExpression(node.expression) &&
    node.expression.expression === target &&
    isIdentifier(target) &&
    target.text === 'orm'
  );
}

/** The rules over the modules `sources` write, each parsed as it is first asked, until it is disposed of. */
export class ClosedRules implements Disposable {
  readonly #api: API;

  readonly #parsed = new Map<string, ReturnType<typeof parseModule>>();

  readonly #sources: Sources;

  /** What the rules read: the parses, the imports, and what they are told of libraries. */
  readonly reading: Omit<WritesReading, 'isFollowed' | 'keptOf'>;

  readonly kept: ReturnType<typeof closedKept>;

  constructor(api: API, sources: Sources) {
    this.#api = api;
    this.#sources = sources;
    this.reading = {
      ...LIBRARIES,
      commits,
      parse: (file) => this.sourceFile(path.basename(file)),
      targetOf: (specifier) => this.#targetOf(specifier),
    };
    this.kept = closedKept({
      ...this.reading,
      application: () => this.files,
      holders: (sourceFile) => stateHoldersOf(sourceFile),
    });
  }

  #targetOf(specifier: string): string | undefined {
    const name = path.basename(specifier);
    const known = [name, `${name}.ts`, `${name}.tsx`].find(
      (each) => this.#sources[each] !== undefined,
    );
    return known !== undefined && specifier.startsWith('./') ? `/app/${known}` : undefined;
  }

  /** The files of the modules, in the order the row writes them. */
  get files(): readonly string[] {
    return Object.keys(this.#sources).map((name) => `/app/${name}`);
  }

  /** What the modules write of what another of them holds. */
  get writes(): ReturnType<SharingSession['writes']> {
    return closedWrites({ ...this.reading, ...this.kept })(this.files);
  }

  sourceFile(name: string): SourceFile {
    let parsed = this.#parsed.get(name);
    if (parsed === undefined) {
      parsed = parseModule(this.#api, `/app/${name}`, this.#sources[name] ?? '');
      this.#parsed.set(name, parsed);
    }
    return parsed.sourceFile;
  }

  /** The first name the module `name` keeps between calls, of its code the server may run. */
  keptIn(name: string): string | undefined {
    return firstIn([this.sourceFile(name)], (node) => this.kept.keptAt(node)?.text, runsOffServer);
  }

  /** Each constant another module holds that a module of these keeps by its use, `plans.ts#PLANS`. */
  get keptOfOthers(): readonly string[] {
    const found = this.files
      .filter((file) => isScript(file))
      .flatMap((file) => this.kept.keptOf(this.sourceFile(path.basename(file))))
      .map(({ holder, name }) => `${path.basename(holder)}#${name}`);
    return [...new Set(found)];
  }

  [Symbol.dispose](): void {
    for (const each of this.#parsed.values()) {
      each[Symbol.dispose]();
    }
  }
}
