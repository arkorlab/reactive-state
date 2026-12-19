import type { ModuleKind } from './modules.ts';
import { type Called, type Facts, mergedFacts } from './reach-facts.ts';
import { isScript } from './typescript.ts';

/**
 * What a route's judgement finds past a call of a `'use server'` module (`closed-operations.ts` says
 * which calls a module may make): the facts of the operation's module and of every module it
 * reaches as the authority runs it, each module once a party — and, beside Drizzle's builders,
 * what those modules run as they load, which the call brings before the party's evaluation where
 * no reading of the party's own reach reads it: an operations module the party's own code calls
 * is none of the modules its imports reach.
 */

/** One module the compile's reach reaches from another, as what is past a call is read. */
export interface CallEdge {
  readonly file: string;
  readonly kind: ModuleKind;
  /** Of an operation's module the importer may call, the export it may call (`calledIn`). */
  readonly calls?: string | undefined;
}

/** What the compile's reach answers of the application's modules (`PastCalls`). */
export interface CallReach {
  /** The application's modules `file` reaches, each with whether `file` may call it. */
  readonly reached: (file: string) => Iterable<CallEdge>;
  /** Whether what runs past a call runs `edge`'s module: where the caller runs, or called. */
  readonly follows: (edge: CallEdge) => boolean;
  /** What `file` holds itself. */
  readonly own: (file: string) => Facts;
  /**
   * What `files`, the modules found past a call the authority's evaluation makes, run as they load
   * that can read the database or make a query builder (`ModulesAtLoad.pastCall`), each asked
   * once: read beside a builder of Drizzle's alone — where `builder` says the caller's reach holds
   * one, or the database's module builds.
   */
  readonly atLoad: (files: readonly string[], builder: boolean) => string | undefined;
}

/** How what is found past a call is read (`PastCalls.first`). */
export interface PastReading {
  /** The facts as a side's are read: a builder of Drizzle's a library, or none (`builders.ts`). */
  readonly read: (facts: Facts) => Facts;
  /**
   * Of what the authority evaluates, whether the party reaches a builder of Drizzle's without any
   * call: what the modules past a call run as they load is read beside one (`CallReach.atLoad`) —
   * a shell's judgement's too. None of what Next.js renders, where a builder is a library.
   */
  readonly builder?: boolean;
}

/** One party's reading of what is past its calls, as `PastCalls.first` goes through them. */
interface Walk {
  /** The modules read: what the party reaches without a call, then what is past each call read. */
  readonly seen: Set<string>;
  readonly read: (facts: Facts) => Facts;
  /**
   * Whether a builder of Drizzle's is reached so far, by the party or past a call read before —
   * a module past a later call may make one of what such a module exports, importing none itself;
   * none (`undefined`) where what modules run as they load is not read (`PastReading.builder`).
   */
  builder: boolean | undefined;
  /**
   * What was read while no builder was reached, in order: the party's own reach (of no call), then
   * what is past each call that found nothing. Where a builder is reached later, the party
   * evaluates beside it, and what these run as they load is asked then (`#before`): which call
   * comes first changes nothing of what the modules ran.
   */
  readonly before: { readonly edge: CallEdge | undefined; readonly files: readonly string[] }[];
}

/**
 * The first call of a party's whose operation's module, or a module that one reaches, holds a fact
 * (`first`), of what the compile's reach answers (`CallReach`).
 */
export class PastCalls {
  readonly #reach: CallReach;
  /** How a reason names a module, by its file: `actions/track.ts`. */
  readonly #nameOf: (file: string) => string;

  constructor(reach: CallReach, nameOf: (file: string) => string) {
    this.#reach = reach;
    this.#nameOf = nameOf;
  }

  /**
   * `facts`, found of `past`, the modules past a call, with what those run as they load beside a
   * builder of Drizzle's (`CallReach.atLoad`), where the walk reads it. A builder found here
   * counts for the calls read after.
   */
  #loaded(facts: Facts, past: readonly string[], walk: Walk): Facts {
    if (walk.builder === undefined) {
      return facts;
    }
    if (facts.builder !== undefined) {
      walk.builder = true;
    }
    const atLoad = this.#reach.atLoad(past, walk.builder);
    return atLoad === undefined ? facts : { ...facts, atLoad };
  }

  /**
   * What is found past the call `edge` makes: the facts of the operation's module and of every
   * module it reaches as `CallReach.follows` lets, each once (`Walk.seen`, which holds what the
   * party reaches without the call), with what those modules run as they load (`#loaded`), as the
   * walk's `read` reads the facts of a side — none where they hold nothing.
   */
  #past(edge: CallEdge, walk: Walk): Called | undefined {
    let facts: Facts = {};
    const past: string[] = [];
    const queue = [edge.file];
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      if (walk.seen.has(file)) {
        continue;
      }
      walk.seen.add(file);
      past.push(file);
      facts = mergedFacts(facts, this.#reach.own(file));
      for (const next of this.#reach.reached(file)) {
        if (this.#reach.follows(next) && isScript(next.file)) {
          queue.push(next.file);
        }
      }
    }
    const had = walk.builder;
    const found = walk.read(this.#loaded(facts, past, walk));
    if (edge.calls !== undefined && Object.keys(found).length > 0) {
      return { facts: found, module: this.#nameOf(edge.file), operation: edge.calls };
    }
    if (walk.builder === false) {
      walk.before.push({ edge, files: past });
    }
    return had === false && walk.builder === true ? this.#before(edge, walk) : undefined;
  }

  /**
   * What the modules read before a builder was reached run as they load beside it, now that the
   * call `by` reached one: of what is past an earlier call, that call's; of the party's own reach,
   * `by`'s, the call that brings the builder it is read beside.
   */
  #before(by: CallEdge, walk: Walk): Called | undefined {
    for (const { edge = by, files } of walk.before.splice(0)) {
      const atLoad = this.#reach.atLoad(files, true);
      if (atLoad !== undefined && edge.calls !== undefined) {
        return {
          facts: walk.read({ atLoad }),
          module: this.#nameOf(edge.file),
          operation: edge.calls,
        };
      }
    }
    return undefined;
  }

  /** The first of `edges` that is a call past which a fact is found (`#past`). */
  #firstPast(edges: Iterable<CallEdge>, walk: Walk): Called | undefined {
    for (const edge of edges) {
      const called =
        edge.calls === undefined || walk.seen.has(edge.file) ? undefined : this.#past(edge, walk);
      if (called !== undefined) {
        return called;
      }
    }
    return undefined;
  }

  /**
   * The first operation a module of `from` may call whose module, with what it reaches past the
   * call, holds a fact (`#past`), as `reading` reads what is found there: `base`, what the party
   * reaches without any call, is read of its own, and each module past a call once a party. `own`
   * are calls of the party's that are no module's whole (`SharingSession.operationsOf`, of some of a file's
   * code), read first.
   */
  first(
    from: Iterable<string>,
    base: ReadonlySet<string>,
    reading: PastReading,
    own: ReadonlyMap<string, string>,
  ): Called | undefined {
    const walk: Walk = {
      before: reading.builder === false ? [{ edge: undefined, files: [...base] }] : [],
      builder: reading.builder,
      read: reading.read,
      seen: new Set(base),
    };
    const edges = [...own].map(([file, calls]): CallEdge => ({ calls, file, kind: 'operations' }));
    const found = this.#firstPast(edges, walk);
    if (found !== undefined) {
      return found;
    }
    for (const file of from) {
      const called = this.#firstPast(this.#reach.reached(file), walk);
      if (called !== undefined) {
        return called;
      }
    }
    return undefined;
  }
}
