import type { Node } from 'typescript/ast';

/**
 * Summaries of functions whose reading reads other functions' summaries (`param-writes.ts`): each
 * function read once, and a group of functions that reach one another — a strongly connected group,
 * found as Tarjan's walk finds it — read again, every one of it once a pass, the last reached first,
 * until no summary of it changes: a least fixpoint, each first taken for the least summary. A
 * function past the depth followed, and a group past the passes it is read, are taken for the most;
 * a function of a group is read again at the depth it was first read at, so that the same calls of
 * it are past the depth each pass.
 */

/** How a summary is read, compared and bounded. */
export interface Summarizing<Summary, Context> {
  /** `fn` read now: what it does, reading the summaries of the functions it calls (`Summaries.of`). */
  readonly read: (fn: Node, context: Context) => Summary;
  /** Whether two passes' summaries of one function are the same: a summary only grows. */
  readonly same: (before: Summary, after: Summary) => boolean;
  /** What a function of a group not read yet is first taken for: the least. */
  readonly least: Summary;
  /** What a function past the depth, or of a group past the passes, is taken for: the most. */
  readonly most: Summary;
  /** How many functions a reading follows one into the next, and how many passes a group, at most. */
  readonly limits: { readonly deep: number; readonly passes: number };
}

export class Summaries<Summary, Context> {
  readonly #how: Summarizing<Summary, Context>;
  /** Each function's summary, its group settled. */
  readonly #done = new WeakMap<Node, Summary>();
  /** What each function of a group under way was found so far. */
  readonly #partial = new Map<Node, Summary>();
  /** The place each function under way was first reached at, and the lowest one it reaches back to. */
  readonly #index = new Map<Node, number>();
  readonly #low = new Map<Node, number>();
  /** The functions under way whose group is not settled, in the order they were reached. */
  readonly #stack: Node[] = [];
  /** The functions being read now, outermost first. */
  readonly #frames: Node[] = [];
  /** The functions a cycle reached back to: a group of them is read again. */
  readonly #entered = new Set<Node>();
  /** The depth each function under way was first read at. */
  readonly #depth = new Map<Node, number>();
  /** How much deeper than the frames show the function being read again was first read. */
  #below = 0;
  /** The group being read again now: its functions answer what they were found last pass. */
  #settling: ReadonlySet<Node> = new Set();
  #reached = 0;

  constructor(how: Summarizing<Summary, Context>) {
    this.#how = how;
  }

  /** The function being read now reaches back to the place `index`. */
  #lower(index: number): void {
    const caller = this.#frames.at(-1);
    if (caller !== undefined) {
      this.#low.set(caller, Math.min(this.#low.get(caller) ?? index, index));
    }
  }

  /** `fn` of a group read again, at the depth it was first read at (see above). */
  #again(fn: Node, context: Context): Summary {
    const outer = this.#below;
    this.#below = (this.#depth.get(fn) ?? 0) - this.#frames.length;
    this.#frames.push(fn);
    try {
      return this.#how.read(fn, context);
    } finally {
      this.#frames.pop();
      this.#below = outer;
    }
  }

  /** `group`, a cycle, read again a pass at a time until no summary of it changes (see above). */
  #settle(group: readonly Node[], context: Context): void {
    const outer = this.#settling;
    this.#settling = new Set(group);
    // The last reached first: what each function calls is read before it, a cycle's back edge once.
    const order = group.toReversed();
    try {
      for (let pass = 0; pass < this.#how.limits.passes; pass += 1) {
        let changed = false;
        for (const each of order) {
          const before = this.#partial.get(each) ?? this.#how.least;
          const after = this.#again(each, context);
          if (!this.#how.same(before, after)) {
            this.#partial.set(each, after);
            changed = true;
          }
        }
        if (!changed) {
          return;
        }
      }
      for (const each of group) {
        this.#partial.set(each, this.#how.most);
      }
    } finally {
      this.#settling = outer;
    }
  }

  /** `fn` read for the first time, and its group settled where it is the group's first. */
  #visit(fn: Node, context: Context): Summary {
    const index = this.#reached;
    this.#reached += 1;
    this.#index.set(fn, index);
    this.#low.set(fn, index);
    this.#depth.set(fn, this.#frames.length + this.#below);
    this.#stack.push(fn);
    this.#frames.push(fn);
    let summary: Summary;
    try {
      summary = this.#how.read(fn, context);
    } finally {
      this.#frames.pop();
    }
    this.#partial.set(fn, summary);
    const low = this.#low.get(fn) ?? index;
    this.#lower(low);
    if (low !== index) {
      return summary;
    }
    const group = this.#stack.splice(this.#stack.indexOf(fn));
    if (group.some((each) => this.#entered.has(each))) {
      this.#settle(group, context);
    }
    for (const each of group) {
      this.#done.set(each, this.#partial.get(each) ?? this.#how.most);
      this.#partial.delete(each);
      this.#index.delete(each);
      this.#low.delete(each);
      this.#depth.delete(each);
      this.#entered.delete(each);
    }
    return this.#done.get(fn) ?? this.#how.most;
  }

  /** `fn`'s summary (see above). */
  of(fn: Node, context: Context): Summary {
    const done = this.#done.get(fn);
    if (done !== undefined) {
      return done;
    }
    if (this.#settling.has(fn)) {
      return this.#partial.get(fn) ?? this.#how.least;
    }
    const index = this.#index.get(fn);
    if (index !== undefined) {
      // A cycle back to a function under way: what it was found so far.
      this.#entered.add(fn);
      this.#lower(index);
      return this.#partial.get(fn) ?? this.#how.least;
    }
    const deep = this.#frames.length + this.#below >= this.#how.limits.deep;
    return deep ? this.#how.most : this.#visit(fn, context);
  }
}
