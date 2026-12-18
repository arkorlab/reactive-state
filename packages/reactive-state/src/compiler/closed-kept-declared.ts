import {
  type ClassLikeDeclaration,
  type ExportAssignment,
  factory,
  type Identifier,
  isClassDeclaration,
  isExportAssignment,
  isIdentifier,
  isSourceFile,
  isVariableDeclaration,
  type Node,
  type SourceFile,
  type VariableDeclaration,
} from 'typescript/ast';

import type { Carried } from './closed-kept-carried.ts';
import { givesState, keepsItself } from './closed-kept-given.ts';
import { handedOutAt, handedState } from './closed-kept-handed.ts';
import { topDeclarationOf, topLevelOf } from './closed-kept-names.ts';
import {
  isDrizzle,
  type KeptReading,
  usedPerCall,
  type UseReading,
  writtenAtNode,
} from './closed-kept.ts';
import { ANY, constantOfPart, variableOf } from './closed-part-places.ts';
import { type Kept, partsOf, usesOf } from './closed-part-uses.ts';
import { type Parts } from './closed-parts.ts';
import { isAnswering, isReadIn, isSegmentExport } from './closed-segments.ts';
import type { Holder, HolderReading } from './closed-writes-holders.ts';
import { stateAmong, type StateHolder } from './module-state.ts';
import type { KeptAt, SharingSession } from './readings.ts';
import { useOf } from './uses.ts';

/**
 * What a module keeps between calls (`closedKept`), by a closed rule: what a module holds is judged by its declaration, and else by a closed list of
 * the uses that only read it. Nothing checks it at run time, and what one visitor's request leaves
 * in a module a shared document shows to every other: so a form the rule does not know keeps what it
 * holds, whatever it is.
 *
 * - **The declaration.** A name a module holds state by at its top level, as a shared child's and a
 *   shell's judgements read one (`stateAmong`, `module-state.ts`, with what a builder of Drizzle's
 *   made and the names the module holds the application's database by), keeps it whatever the code
 *   does with it, but a constant the code writes whole (`closed-whole.ts`) — a primitive, a
 *   function, what the language's own functions make that holds nothing of the application's, what
 *   a library of a short list makes, an object or a list of such values — and what a segment
 *   exports for Next.js alone to read (`closed-segments.ts`). It is answered once of each file, at
 *   the file itself, the node a walk of a module's code whole meets first (`firstIn`), by the
 *   identifier of the name's declaration; of `default`, by one of that text that stands in the
 *   file.
 * - **The uses.** Of a constant the code writes whole that holds an object or a list, each use any
 *   module makes is followed, from each read outwards, to one of the list that only reads
 *   (`closed-part-uses.ts`); any other keeps it, at the node that makes it: a write in place each
 *   time a function is called, and a hand-out, as the module loads too, as whoever it is handed to
 *   may write by later. What its own module writes into it as it loads is what it holds. What
 *   another module does with it is said by its writer (`keptOf`), for the rule of what one module
 *   writes of another's (`closed-writes.ts`).
 * - **What else a module holds** — a function, a class, a component a library's function made, an
 *   import — shows no state by its declaration, and no use of it is followed. It is kept by what a
 *   member of it is given as the module loads, `viewerName.cache = new Map()`, but a primitive, a
 *   function, a component, an element, or a literal declared immutable of those; of a class, by a
 *   static method that writes a member of `this`, `this.instance ??= new Cart()`, or gives `this`
 *   another name (`closed-kept-given.ts`); by its hand-out as the module loads to a function of the
 *   application's, `withCache(viewerName)`, `withCaches([viewerName])`, or to any call beside one,
 *   `FNS.forEach(withCache)`, and to a promise's `then`, `catch` or `finally`, to `forEach` or to a
 *   timer, `Promise.resolve(viewerName).then(…)`, whose function may give it a member; by its read
 *   within a function written in place that the language calls as the module loads, which may hand
 *   it anywhere, `FNS.forEach((fn) => withCache(fn))`, `new Promise((resolve) => {
 *   withCache(viewerName); resolve(); })` (`closed-kept-handed.ts`); and by a write in place each
 *   time a function is called, `recent.last = name`, or as the module loads within a loop, `for
 *   (const fn of FNS) fn.cache = new Map()` (`closed-kept.ts`).
 *
 * The rule follows no call, and these are its known limits (the package's notes, "Known limits").
 * Two of them are accepted outright: a component that writes into a value it is handed, as a prop, as a
 * context's value or as a state; and a function that writes into an object declared `as const` it
 * is handed, which TypeScript lets be handed as one that may be written. The others:
 *
 * - a write into a document, or a module of a computed name, that is loaded as the code runs, by
 *   whatever it is handed on to (`closed-part-uses.ts`);
 * - a primitive a function or a class holds by a member, given another value by whoever the
 *   function is handed to, or through a copy of a constant that holds it: `mark(load, id)`, and of
 *   a class's static method, `mark(this, id)`; and any member a function of the application's gives
 *   one it is handed each time a function is called, or by a function of the module's own its top
 *   level calls, itself or through a library's call it hands it to, `each([viewerName], (fn) => {
 *   fn.cache = new Map(); })`, through a library's that composes functions,
 *   `flow([withCache])(viewerName)`, through the comma, `(0, withCache)(viewerName)`, or by a
 *   getter of what is handed, `withCaches({ get viewer() { return viewerName; } })`;
 * - an object given a list's changing method by a list, `{ length: 0, push: NAMES.push }`;
 * - a method of a reader's name, `includes`, of a parameter, of a `let` given its value after it is
 *   declared, of what `Object.create` makes, of what a `Map`, `Object.values` or a list's own
 *   method answers of the module's, `APIS.at(0)`, `for (const api of APIS)`, of a list another
 *   module gives a method, or `Object.defineProperty` its own, and of what `fetch` answers given
 *   another value on `globalThis`, whatever it is handed: of what the code does not show, a method
 *   is the language's (`closed-kept-owning.ts`);
 * - a loop's own variable that holds the state itself, `for (const cache of [new Map()])`;
 * - a changing method of the language's borrowed through `bind`, or through
 *   `Function.prototype.call.call`;
 * - a function of a package's that says `this`, put into a constant and called of it;
 * - a list given a method of its own after it is written, by a name of the language's;
 * - a pattern of no flag `g` compiled anew, `WORD.compile(text)`;
 * - a module loaded by `module.require`, or by what `createRequire` answers;
 * - where the modules the application runs are not known, a write of a place of a list another
 *   module moves, as it loads or each time a function is called, which names that place alone
 *   (`partsOf`): only a compile of `share: false` gives no roots, and it shares nothing
 *   (`routes.ts`).
 *
 * And it refuses more than it should of a name two modules a module exports everything of again
 * show of other values: an import of it, or a write of `ns.X`, is read as of the first
 * (`holdersOfName`), where the language shows none. Its defaults take what it does not follow for
 * kept (the package's notes, "Known limits").
 */

/** What the rule is told of each module, beside its code. */
interface DeclaredReading extends HolderReading, KeptReading {
  /** What of `sourceFile`'s top level may hold state (`ModuleSummary.state`). */
  readonly holders: (sourceFile: SourceFile) => readonly StateHolder[];
  /** Every module the application runs, where that is known. */
  readonly application?: () => readonly string[] | undefined;
}

/**
 * What the rule answers, with what the rule of what one module writes of another's asks of it, and
 * that of what makes a `shared` module answer otherwise (`writtenAt`).
 */
interface KeptAnswers {
  /** What `node` keeps between calls, with the code that keeps it and how (`KeptAt`). */
  readonly kept: SharingSession['keptAt'];
  /** The name alone `node` keeps between calls (`kept`), as the rule's tables read it. */
  readonly keptAt: (node: Node) => Identifier | undefined;
  /** Whether the uses of what `carried` is of are followed (`UseReading.isFollowed`). */
  readonly isFollowed: (carried: Carried) => boolean;
  /**
   * The constants of other modules that `sourceFile`'s code keeps, in the order it uses them, each
   * with the use (`by`), and whether it writes into it in place: else it hands it on.
   */
  readonly keptOf: (sourceFile: SourceFile) => readonly KeptHolder[];
  /**
   * The name of what the code at `node` writes in place, or may, each time a function of the module
   * is called, of what its top level holds, as the rule reads a write: none of what it hands on.
   */
  readonly writtenAt: (node: Node) => Identifier | undefined;
}

/** A constant of another module that a module's code keeps by a use of it (`KeptAnswers.keptOf`). */
export interface KeptHolder extends Holder {
  readonly by: Node;
  readonly written: boolean;
}

/** What declares `name`, of `sourceFile`'s top level: a variable, or, of `default`, an export. */
function declarationOf(
  name: string,
  sourceFile: SourceFile,
): ExportAssignment | VariableDeclaration | undefined {
  const declared = topLevelOf(sourceFile).get(name);
  return declared === undefined
    ? sourceFile.statements.find((statement) => isExportAssignment(statement))
    : variableOf(declared);
}

/** An identifier of `name`'s text that stands in `sourceFile`, as a name no declaration gives. */
function standingName(sourceFile: SourceFile, name: string): Identifier {
  const made = factory.createIdentifier(name);
  Object.defineProperty(made, 'parent', { value: sourceFile });
  return made;
}

/**
 * The name `sourceFile` holds `made`, a class it makes as it loads, by: the outermost variable's or
 * class's it stands in, or its own; else `default`.
 */
function nameOfMade(made: ClassLikeDeclaration, sourceFile: SourceFile): Identifier {
  let named = made.name;
  for (let at: Node = made; !isSourceFile(at); at = at.parent) {
    if ((isVariableDeclaration(at) || isClassDeclaration(at)) && at.name !== undefined) {
      named = isIdentifier(at.name) ? at.name : named;
    }
  }
  return named ?? standingName(sourceFile, 'default');
}

/** The first name `sourceFile` holds state by, as its declarations show (see above). */
function stateOf(
  sourceFile: SourceFile,
  parts: Parts,
  reading: DeclaredReading,
): Identifier | undefined {
  // The names of a holder are of one declaration, but the `var`s of a block, which tells nothing.
  const isExempt = ({ names }: StateHolder): boolean => {
    const [name = ''] = names;
    const declaration = declarationOf(name, sourceFile);
    return (
      (declaration !== undefined && parts.tells(declaration)) ||
      (isSegmentExport(sourceFile.fileName, name) && !isReadIn(sourceFile, name))
    );
  };
  const holders = reading.holders(sourceFile).filter((holder) => !isExempt(holder));
  const name = stateAmong(holders, {
    built: (each) => reading.built(sourceFile.fileName, each),
    handles: reading.handlesOf(sourceFile),
  });
  if (name !== undefined) {
    return topLevelOf(sourceFile).get(name) ?? standingName(sourceFile, name);
  }
  const made = keepsItself(sourceFile);
  return made === undefined ? undefined : nameOfMade(made, sourceFile);
}

/**
 * The constants `uses`, of `sourceFile`'s code, keep, each by the node that does, and how: of the
 * file's own, and of another module's, one it writes into; what it hands on of another's, its own
 * code keeps nothing by.
 */
function namesKept(sourceFile: SourceFile, uses: readonly Kept[]): ReadonlyMap<Node, KeptAt> {
  const names = new Map<Node, KeptAt>();
  for (const { by, parts, written } of uses) {
    const perCall = usedPerCall(by);
    for (const part of parts) {
      const { declared, holder, name } = constantOfPart(part);
      const isOwn = holder === sourceFile.fileName;
      if (isOwn ? perCall || !written : perCall && written) {
        const kind = written ? 'written' : 'handed';
        names.set(by, { at: by, kind, name: declared ?? standingName(sourceFile, name) });
      }
    }
  }
  return names;
}

/**
 * Where `sourceFile` declares `name`, a name it holds state by (`stateOf`): its identifier, where it
 * stands in the file; else what the file exports by default; else the file.
 */
function declaredAt(name: Identifier, sourceFile: SourceFile): Node {
  if (name.pos >= 0) {
    return name;
  }
  return sourceFile.statements.find((statement) => isExportAssignment(statement)) ?? sourceFile;
}

/** What `make` answers of each source file, made once. */
function once<Answer>(
  make: (sourceFile: SourceFile) => Answer,
): (sourceFile: SourceFile) => Answer {
  const made = new WeakMap<SourceFile, { readonly answer: Answer }>();
  return (sourceFile) => {
    let known = made.get(sourceFile);
    if (known === undefined) {
      known = { answer: make(sourceFile) };
      made.set(sourceFile, known);
    }
    return known.answer;
  };
}

/** The closed rule's answer of what a module keeps between calls (see above). */
export function closedKept(reading: DeclaredReading): KeptAnswers {
  const parts = partsOf(reading, reading.application);
  const isFollowed = ({ key, name, nextKey }: Carried): boolean => {
    // Of a member of a member, what it is read of is not told.
    const declared = nextKey === undefined ? topDeclarationOf(name) : undefined;
    const held = declared === undefined ? [] : parts.ofDeclared(declared);
    return (key === undefined ? held : parts.read(held, key ?? ANY.member)).length > 0;
  };
  const inPlace: UseReading = { ...reading, isFollowed };
  const declaredIn = once((sourceFile) => stateOf(sourceFile, parts, reading));
  // What a segment's function answers Next.js is kept by no one, but by the code that reads its name.
  // A call that moves what a list holds, `PLANS.reverse()`, fills the list (`partsOf`).
  const usesIn = once((sourceFile) =>
    usesOf(sourceFile, parts).filter(({ by }) => !isAnswering(by)),
  );
  const namesIn = once((sourceFile) => namesKept(sourceFile, usesIn(sourceFile)));
  const writesIn = once((sourceFile) => {
    return namesKept(
      sourceFile,
      usesIn(sourceFile).filter(({ written }) => written),
    );
  });
  const writtenPerCall = (node: Node): Identifier | undefined => {
    const written = writtenAtNode(node, inPlace);
    return written !== undefined && usedPerCall(node) ? written.name : undefined;
  };
  const filledAt = once((sourceFile) => {
    const writes = usesIn(sourceFile).filter(({ written }) => written);
    return new Set(writes.flatMap(({ by }) => [by, useOf(by).parent]));
  });
  // As the module loads, a member given to what is no part of a constant: a function's, a class's.
  const isGivenState = (node: Node, written: Carried): boolean => {
    const { given, held, name } = written;
    return (
      given !== true &&
      !isDrizzle(written, reading) &&
      (parts.isDeclared(name) || (held.of !== undefined && parts.isDeclared(held.of))) &&
      givesState(node, parts) &&
      !filledAt(node.getSourceFile()).has(node)
    );
  };
  const writtenBy = (node: Node): Identifier | undefined => {
    const written = writtenAtNode(node, inPlace);
    const keeps = written !== undefined && (usedPerCall(node) || isGivenState(node, written));
    return keeps ? written.name : undefined;
  };
  // As the module loads, what a function of the application's is handed that it may give a member,
  // and what a function the language calls then hands out.
  const handedBy = (node: Node): Identifier | undefined =>
    usedPerCall(node) ? handedOutAt(node, parts, reading) : handedState(node, parts, reading);
  const kept = (node: Node): KeptAt | undefined => {
    if (isSourceFile(node)) {
      const name = declaredIn(node);
      return name && { at: declaredAt(name, node), kind: 'made', name };
    }
    const written = writtenBy(node);
    if (written !== undefined) {
      // What the module's top level gives a member of as it loads is no write between calls: a
      // member that code may change.
      return { at: node, kind: usedPerCall(node) ? 'written' : 'given', name: written };
    }
    const handed = handedBy(node);
    return handed === undefined
      ? namesIn(node.getSourceFile()).get(node)
      : { at: node, kind: 'handed', name: handed };
  };
  return {
    isFollowed,
    kept,
    keptAt: (node) => kept(node)?.name,
    keptOf: (sourceFile) => {
      return usesIn(sourceFile)
        .toSorted((one, other) => one.by.pos - other.by.pos)
        .flatMap(({ by, parts: held, written }) =>
          held.map((part) => ({ ...constantOfPart(part), by, written })),
        )
        .filter(({ holder }) => holder !== sourceFile.fileName);
    },
    writtenAt: (node) => writtenPerCall(node) ?? writesIn(node.getSourceFile()).get(node)?.name,
  };
}
