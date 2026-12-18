import {
  type BindingName,
  type CallExpression,
  type Identifier,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isIdentifier,
  isModuleBlock,
  isSourceFile,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { runsOffServer } from './closed-browser.ts';
import { declarationOf, topLevelOf } from './closed-kept-names.ts';
import { usedPerCall } from './closed-kept.ts';
import { stepsOf } from './closed-part-forms.ts';
import { type Held, type Part, type PartsReading } from './closed-part-places.ts';
import { goes, kept, names, READ, type Step, type Steps } from './closed-part-steps.ts';
import { Parts } from './closed-parts.ts';
import { exportedNames } from './closed-writes-holders.ts';
import { firstIn } from './first-runs.ts';
import { callsRequire, isImport, literalSpecifier } from './load-specifiers.ts';
import { readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';

/**
 * Which uses the code of a file makes of the constants the code writes whole (`closed-parts.ts`),
 * of this module or of another, that are none of those that only read (`keptIn`), as the closed rule
 * of what a module keeps between calls asks them (`closed-kept-declared.ts`). Each read of a name
 * that holds a part of one, and each module the file loads as it runs, is followed outwards from
 * where it stands (`closed-part-forms.ts`): through members, conditions, calls the rule knows and
 * the names the file gives what it holds, to what uses it. No call of the application's is followed,
 * and a name no further than the file. A document loaded as the code runs, `import('./en.json')`, and
 * a module of a name the code computes are kept by a write in place alone, as an application loads
 * its messages by its reader's language, to hand them on. The code of the browser alone uses nothing
 * the server holds (`runsOffServer`).
 */

/** What a file reads by each name it declares, and the modules it loads as it runs. */
interface Reads {
  readonly byName: ReadonlyMap<Identifier, readonly Identifier[]>;
  readonly loads: readonly Load[];
}

/** A call that loads a module as it runs, `import('./plans')`: of a name the code computes, none. */
interface Load {
  readonly call: CallExpression;
  readonly specifier: string | undefined;
}

/** A use of parts of constants that is none of those that only read them. */
export interface Kept {
  readonly by: Node;
  readonly parts: readonly Part[];
  /** Whether it writes into them in place; what is handed on, code may write by later. */
  readonly written: boolean;
}

/**
 * How many places of a value a name is followed at, and how far down each may be: a value made of
 * itself again, `list = { next: list }`, has no end of either.
 */
const PLACES = { deepest: 32, most: 128 } as const;

/** What each file reads, where the server may run it, read once. */
const READS = new WeakMap<SourceFile, Reads>();

/**
 * Whether `node` loads a module as it runs, by `import()` or a call of `require` (`callsRequire`): not
 * by `module.require`, nor by what `createRequire` answers.
 */
function loadsModule(node: Node): node is CallExpression {
  return callsRequire(node) || isImport(node);
}

/** `value`, after what `lists` holds by `key`. */
function add<Key, Value>(lists: Map<Key, Value[]>, key: Key, value: Value): void {
  const list = lists.get(key);
  if (list === undefined) {
    lists.set(key, [value]);
  } else {
    list.push(value);
  }
}

/** What `sourceFile`'s code reads (`Reads`), read once. */
function readsOf(sourceFile: SourceFile): Reads {
  const known = READS.get(sourceFile);
  if (known !== undefined) {
    return known;
  }
  const byName = new Map<Identifier, Identifier[]>();
  const loaded: Load[] = [];
  firstIn(
    [sourceFile],
    (node) => {
      if (isIdentifier(node) && readsBinding(node)) {
        const declared = declarationOf(node)?.declared;
        if (declared !== undefined && declared !== node) {
          add(byName, declared, node);
        }
      } else if (loadsModule(node)) {
        loaded.push({ call: node, specifier: literalSpecifier(node.arguments[0]) });
      }
    },
    runsOffServer,
  );
  const reads = { byName, loads: loaded };
  READS.set(sourceFile, reads);
  return reads;
}

/**
 * Whether code the file's own reads do not show may read the name `found` declares: one a module
 * exports, or a namespace's, and one no scope declares.
 */
function isSeenOutside(found: ReturnType<typeof declarationOf>): boolean {
  if (found === undefined || isModuleBlock(found.scope)) {
    return true;
  }
  const { declared, scope } = found;
  return isSourceFile(scope) && exportedNames(scope, declared.text).length > 0;
}

/** Follows what one file's code does with the parts of constants it reads (see above). */
class Walk {
  readonly #parts: Parts;

  readonly #reads: Reads;

  /** What each name was found to hold so far: the parts, by where. */
  readonly #known = new Map<Identifier, Map<string, Set<Part>>>();

  constructor(sourceFile: SourceFile, parts: Parts) {
    this.#reads = readsOf(sourceFile);
    this.#parts = parts;
  }

  /** Where `step`, to another expression or to a name, takes what it holds from there. */
  #past(step: Exclude<Step, { readonly by: Node }>): Steps {
    return 'on' in step
      ? stepsOf(step.on, step.held, this.#parts)
      : this.#named(step.name, step.held);
  }

  /** What is read of `name`, which is given what holds `held`: of a pattern, what each name takes. */
  #named(name: BindingName, held: readonly Held[]): Steps {
    if (!isIdentifier(name)) {
      return name.elements.flatMap((element) =>
        isBindingElement(element) ? names(element.name, this.#parts.taken(element, held)) : READ,
      );
    }
    const found = declarationOf(name);
    const declared = found?.declared ?? name;
    const more = this.#more(declared, held);
    if (more === undefined) {
      return kept(name, held);
    }
    const reads = this.#reads.byName.get(declared) ?? [];
    return [
      ...(isSeenOutside(found) ? kept(name, more) : READ),
      ...reads.flatMap((read) => goes(read, more)),
    ];
  }

  /**
   * What `held` adds to what `declared` was found to hold; none where it would be at more places,
   * or at one further down, than a name is followed at (`PLACES`).
   */
  #more(declared: Identifier, held: readonly Held[]): readonly Held[] | undefined {
    if (held.some(({ at }) => at.length > PLACES.deepest)) {
      return undefined;
    }
    const known = this.#known.get(declared) ?? new Map<string, Set<Part>>();
    this.#known.set(declared, known);
    const more: Held[] = [];
    for (const each of held) {
      const place = JSON.stringify(each.at);
      const there = known.get(place) ?? new Set();
      known.set(place, there);
      if (!there.has(each.part)) {
        there.add(each.part);
        more.push(each);
      }
    }
    return known.size > PLACES.most ? undefined : more;
  }

  /** The uses that keep what they use, from each of `steps` on. */
  from(steps: Steps): readonly Kept[] {
    const found: Kept[] = [];
    const next: Step[] = [...steps];
    for (let step = next.pop(); step !== undefined; step = next.pop()) {
      if ('by' in step) {
        const { by, held, written } = step;
        const parts = written ? held.map(({ part }) => part) : this.#parts.lent(held);
        found.push(...(parts.length === 0 ? [] : [{ by, parts, written }]));
      } else {
        for (const each of this.#past(step)) {
          next.push(each);
        }
      }
    }
    return found;
  }
}

/** Whether `held` is a document's, or that of a module of any name. */
function isUnread(held: readonly Held[]): boolean {
  return held.some(({ part }) => typeof part === 'string');
}

/** The uses of constants that `sourceFile`'s code makes, of what `parts` shows, and that do not only read. */
function keptIn(sourceFile: SourceFile, parts: Parts): readonly Kept[] {
  const reads = readsOf(sourceFile);
  const steps = [...topLevelOf(sourceFile).values()].flatMap((declared) => {
    const held = parts.ofDeclared(declared);
    return (reads.byName.get(declared) ?? []).flatMap((read) => goes(read, held));
  });
  const unread: Step[] = [];
  for (const { call, specifier } of reads.loads) {
    const held = parts.ofLoaded(specifier, sourceFile.fileName);
    (isUnread(held) ? unread : steps).push(...goes(call, held));
  }
  return [
    ...new Walk(sourceFile, parts).from(steps),
    // An application loads its messages by its reader's language, to hand them on.
    ...new Walk(sourceFile, parts).from(unread).filter(({ written }) => written),
  ];
}

/**
 * The uses `sourceFile`'s code makes of constants that are none of those that only read (see above).
 * What it writes into another module's as it loads, `PLANS.reverse()`, may move what that holds, of
 * whatever constant: the uses are read again, of one that holds any of it at any place.
 */
export function usesOf(sourceFile: SourceFile, parts: Parts): readonly Kept[] {
  const uses = keptIn(sourceFile, parts);
  const moved = uses
    .filter((use) => use.written && !usedPerCall(use.by))
    .flatMap((use) => use.parts)
    .filter((part) => typeof part !== 'string' && part.getSourceFile() !== sourceFile);
  return moved.length === 0 ? uses : keptIn(sourceFile, parts.movedIn(new Set(moved)));
}

/** The lists among `parts`, each a list the code writes. */
function listsWithin(parts: readonly Part[]): readonly Part[] {
  return parts.filter((part) => typeof part !== 'string' && isArrayLiteralExpression(part));
}

/**
 * The parts of the constants the modules `reading` parses hold, each with what a module writes into
 * it as it loads, or by a call each time a function is called, which may move what it holds
 * (`Parts.isFilled`): the writes in place its code makes then, of the parts as their literals show
 * them — of its own module, and of each module the application runs, `application`, where that is
 * known: `PLANS.reverse()` of another module moves what a write of a place of the list names, in
 * every module, though it writes none of what the list holds; and such a call fills each list the
 * list holds, at any depth, which a later call may move too. What else moves a part hands it on,
 * which keeps the constant.
 */
export function partsOf(
  reading: Omit<PartsReading, 'answered' | 'isFilled'>,
  application: () => readonly string[] | undefined = () => [],
): Parts {
  const written = new Parts({ ...reading, answered: () => [], isFilled: () => false });
  const filled = new Map<SourceFile, ReadonlySet<Part>>();
  const filledIn = (sourceFile: SourceFile): ReadonlySet<Part> => {
    let parts = filled.get(sourceFile);
    if (parts === undefined) {
      // As it loads, or by a call that may move what it holds, `PLANS.reverse()`, each time: and of
      // such a call, each list the parts it writes hold, at any depth, which it may move to another
      // place too, `GROUPS.reverse(); GROUPS[0].reverse()`.
      const writes = keptIn(sourceFile, written).filter(
        (use) => use.written && (!usedPerCall(use.by) || isCallExpression(use.by)),
      );
      const fills = (use: Kept): readonly Part[] => {
        const moved = isCallExpression(use.by) ? listsWithin(written.within(use.parts)) : [];
        return [...use.parts, ...moved];
      };
      parts = new Set(writes.flatMap((use) => fills(use)));
      filled.set(sourceFile, parts);
    }
    return parts;
  };
  // What a function Next.js calls answers is given its name (`closed-part-answers.ts`).
  const answered = (declared: Identifier): readonly Part[] => {
    const uses = keptIn(declared.getSourceFile(), written);
    return uses.filter(({ by }) => by === declared).flatMap(({ parts }) => parts);
  };
  let anywhere: ReadonlySet<Part> | undefined;
  const filledAnywhere = (): ReadonlySet<Part> => {
    anywhere ??= new Set(
      (application() ?? [])
        .filter((file) => isScript(file))
        .flatMap((file) => [...filledIn(reading.parse(file))]),
    );
    return anywhere;
  };
  return new Parts({
    ...reading,
    answered,
    isFilled: (part) => {
      const sourceFile = typeof part === 'string' ? undefined : part.getSourceFile();
      return (
        sourceFile !== undefined && (filledIn(sourceFile).has(part) || filledAnywhere().has(part))
      );
    },
  });
}
