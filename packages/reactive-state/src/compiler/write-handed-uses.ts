import {
  type Identifier,
  isConstructorDeclaration,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { bindingIdentifiers } from './scope.ts';
import {
  type Bound,
  type HandedUse,
  type Walk,
  writtenAlong,
  writtenThrough,
} from './write-handed-climb.ts';
import {
  type Callable,
  type Callees,
  type Written,
  formalsOf,
  isCallable,
  isProperty,
  argumentsReads,
} from './write-handed-formals.ts';
import { referencesOf } from './write-handed-references.ts';

/**
 * What a function the compile reads may write of what a call hands it (`formalsWritten`), read of
 * each formal's uses in its own code, closures included, and of each name that comes to hold what
 * the formal holds — a variable it initializes, one it is assigned to, a default it is: read
 * conservatively, so that only a use the compile recognizes as a read keeps an actual unwritten.
 *
 * A use reads past a member taken off it, `target.box`, past what holds it as a part — an array, an
 * object, a condition's branch, a logical operand — and past `await` and the answer of a call that
 * may hold it — of the language's functions that change nothing (`nativeUse`), of an array's or
 * text's reading methods (`write-handed-methods.ts`), of a function that answers the formal it is
 * handed as it is — to where it is used. There, an assignment into it, `++`, `delete`, a pattern or
 * a loop that assigns into it, a call of another method of it, which may write it through `this`,
 * what it is put into but a variable of the function's own — an object's member, a name the
 * function does not declare — `yield*`, `throw`, a `for … of` over it, JSX of a component that may
 * write its props, and a call it is handed to, but where what it runs, read the same way, writes no
 * formal it lands at, write it. A comparison, arithmetic, a condition, a key, text, running it,
 * `target()`, and a `return` or a `yield` of the function's own that no call's answer stands
 * between — whose answer the caller reads (`write-call-returns.ts`), and a function that calls it
 * reads on from (`Written.answered`) — read it alone.
 */

/** How many uses of what one formal is handed are read before it is taken for written. */
const LIMIT = 2048;

/** What a function may write of every formal: of one the compile does not read, or past `DEPTH`. */
const EVERY: Written = {
  positions: new Set(),
  from: 0,
  returned: new Set(),
  answered: new Set(),
  answeredFrom: undefined,
};

/** What a function a call back reaches is first taken to write, until it settles. */
const NOTHING: Written = {
  positions: new Set(),
  from: undefined,
  returned: new Set(),
  answered: new Set(),
  answeredFrom: undefined,
};

/** The uses of what a formal is handed, the one that counts most first: of several, it stands. */
const USES: readonly HandedUse[] = ['writes', 'returns', 'answers', 'reads'];

/** How deep calls into functions being read reach before what they write is taken for everything. */
const DEPTH = 64;

/** How many times a function that calls itself is read again before it is taken to write everything. */
const ROUNDS = 8;

/**
 * Each function's formals as read, by the callees of the reading that read them: one reading may
 * see what another does not — other modules' code (`files`) — so none takes another's.
 */
const READ = new WeakMap<Callees, WeakMap<Node, Written>>();

/** What the reading `callees` resolves calls through has read of each function's formals. */
function readBy(callees: Callees): WeakMap<Node, Written> {
  let read = READ.get(callees);
  if (read === undefined) {
    read = new WeakMap();
    READ.set(callees, read);
  }
  return read;
}

/** The functions being read, the innermost last. */
const STACK: Node[] = [];

/** Of the functions being read, those a call back reached, with what each is taken to write meanwhile. */
const ASSUMED = new Map<Node, Written>();

/**
 * By its place in `STACK`, the outermost function being read that each one's reading rests on what
 * is taken to write of (`ASSUMED`), by its place there: none where it rests on none.
 */
const RESTS: (number | undefined)[] = [];

/**
 * What was read of a function whose reading rests on what one further out is taken to write
 * (`rests`, its place in `STACK`), by the reading that read it (`callees`): no function's for good,
 * but the function's while what is taken stands — let go of whole when any of it changes
 * (`formalsWritten`), and the function's for good once what it rests on is read (`settled`). The
 * functions of a cycle that call one another are each read once so, not once for every path
 * through the cycle, which grows as the factorial of how many they are.
 */
const RESTING = new Map<
  Node,
  { readonly callees: Callees; readonly written: Written; rests: number }
>();

/** Notes that the functions being read past the one at `index` of `STACK` rest on it. */
function restOn(index: number): void {
  for (let at = index + 1; at < STACK.length; at += 1) {
    RESTS[at] = Math.min(RESTS[at] ?? index, index);
  }
}

/**
 * Keeps what `fn`, the innermost function being read, is read to write: for good where it rests on
 * nothing taken, and else while that stands (`RESTING`). What rested on `fn` rests on what `fn`
 * rests on, or, where that is nothing, is kept for good with it.
 */
function settled(fn: Node, written: Written, callees: Callees): void {
  const at = STACK.length - 1;
  const rests = RESTS[at];
  if (rests === undefined) readBy(callees).set(fn, written);
  else RESTING.set(fn, { callees, rests, written });
  for (const [each, kept] of RESTING) {
    if (kept.rests < at) continue;
    if (rests === undefined) {
      RESTING.delete(each);
      readBy(kept.callees).set(each, kept.written);
    } else {
      kept.rests = rests;
    }
  }
}

/** Whether two readings of what a function writes of its formals agree. */
function agrees(left: Written, right: Written): boolean {
  return (
    left.from === right.from &&
    left.answeredFrom === right.answeredFrom &&
    sameSet(left.positions, right.positions) &&
    sameSet(left.returned, right.returned) &&
    sameSet(left.answered, right.answered)
  );
}

/** Which of two uses counts: the one `USES` names first. */
function strongest(left: HandedUse, right: HandedUse): HandedUse {
  return USES.indexOf(left) <= USES.indexOf(right) ? left : right;
}

/** Whether two sets of positions hold the same ones. */
function sameSet(one: ReadonlySet<number>, other: ReadonlySet<number>): boolean {
  if (one.size !== other.size) return false;
  for (const position of one) if (!other.has(position)) return false;
  return true;
}

/** What `fn` writes of its formals, and answers of them, read once over its own code (`writesFormal`). */
function readFormals(fn: Callable, callees: Callees): Written {
  const all = argumentsUse(fn, callees);
  let from = all === 'writes' || all === 'returns' ? 0 : undefined;
  let answeredFrom = all === 'answers' ? 0 : undefined;
  const positions = new Set<number>();
  const returned = new Set<number>();
  const answered = new Set<number>();
  const used = { writes: positions, returns: returned, answers: answered };
  for (const [index, formal] of formalsOf(fn).entries()) {
    const use = writesFormal(fn, formal, callees);
    if (use === 'reads') continue;
    if (formal.dotDotDotToken === undefined) used[use].add(index);
    else if (use === 'answers') answeredFrom = Math.min(answeredFrom ?? index, index);
    else from = Math.min(from ?? index, index);
  }
  return { positions, from, returned, answered, answeredFrom };
}

/**
 * The formal positions `fn` may write what a call hands it at, and the first position from which
 * it may write every one — a rest formal's, or 0 where it reads `arguments`; of a function the
 * compile does not read the body of, every one. A call back into a function being read answers
 * what it is taken to write so far, from nothing, and the function is read again until that
 * settles (`ROUNDS`); what was read on the way rests on it, and is kept while it stands alone
 * (`RESTING`).
 */
export function formalsWritten(fn: Node, callees: Callees): Written {
  const known = readBy(callees).get(fn);
  if (known !== undefined) return known;
  if (!isCallable(fn) || fn.body === undefined) return EVERY;
  const index = STACK.indexOf(fn);
  if (index !== -1) {
    restOn(index);
    const assumed = ASSUMED.get(fn) ?? NOTHING;
    ASSUMED.set(fn, assumed);
    return assumed;
  }
  const resting = RESTING.get(fn);
  if (resting?.callees === callees) {
    restOn(resting.rests);
    return resting.written;
  }
  if (STACK.length >= DEPTH) return EVERY;
  STACK.push(fn);
  RESTS.push(undefined);
  let kept = false;
  try {
    const written = readUntilSettled(fn, callees);
    ASSUMED.delete(fn);
    settled(fn, written, callees);
    kept = true;
    return written;
  } finally {
    STACK.pop();
    RESTS.pop();
    // A reading that threw leaves what rested on it unread.
    if (!kept) RESTING.clear();
  }
}

/**
 * What `fn`, the innermost function being read, writes of its formals: read again while what a call
 * back took it to write is not what it is read to write (`ROUNDS`). What was read meanwhile rested
 * on what was taken, and is let go of as that changes.
 */
function readUntilSettled(fn: Callable, callees: Callees): Written {
  let written = readFormals(fn, callees);
  for (let round = 0; ; round += 1) {
    const assumed = ASSUMED.get(fn);
    if (assumed === undefined || agrees(assumed, written)) return written;
    RESTING.clear();
    if (round >= ROUNDS) return EVERY;
    ASSUMED.set(fn, written);
    written = readFormals(fn, callees);
  }
}

/** A name that holds what a formal is handed whole, read in `scope`. */
function wholeOf(name: Identifier, declaration: ParameterDeclaration, scope: Node): Bound {
  return { name, declaration, path: [], scope };
}

/** Whether `fn` may write what `formal` is handed: through it, or a name that comes to hold it. */
function writesFormal(fn: Callable, formal: ParameterDeclaration, callees: Callees): HandedUse {
  // A property of the instance keeps it, for a method to write.
  if (isConstructorDeclaration(fn) && isProperty(formal)) return 'writes';
  const names = bindingIdentifiers(formal.name);
  const pending = names.map((name) => wholeOf(name, formal, fn));
  return pendingUse({ fn, callees, pending, written: (each) => formalsWritten(each, callees) });
}

/**
 * How `fn` uses what it is handed through `arguments`: each read of it, which holds every actual
 * at some position, and each name that comes to hold it — as a rest formal's would be used.
 */
function argumentsUse(fn: Callable, callees: Callees): HandedUse {
  const reads = argumentsReads(fn);
  if (reads.length === 0) return 'reads';
  const walk: Walk = { fn, callees, pending: [], written: (each) => formalsWritten(each, callees) };
  let use: HandedUse = 'reads';
  for (const reference of reads) {
    use = strongest(use, writtenAlong(reference, [undefined], walk));
    if (use === 'writes') return use;
  }
  return strongest(use, pendingUse(walk));
}

/** How `walk`'s function uses what its pending names hold, past `LIMIT` uses taken for written. */
function pendingUse(walk: Walk): HandedUse {
  const seen = new Set<string>();
  let left = LIMIT;
  let use: HandedUse = 'reads';
  for (let each = walk.pending.pop(); each !== undefined; each = walk.pending.pop()) {
    const asked = `${String(each.name.pos)}:${JSON.stringify(each.path)}`;
    if (seen.has(asked)) continue;
    seen.add(asked);
    for (const reference of referencesOf(each)) {
      left -= 1;
      if (left < 0) return 'writes';
      use = strongest(use, writtenThrough(reference, each, walk));
      if (use === 'writes') return use;
    }
  }
  return use;
}
