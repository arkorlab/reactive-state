/**
 * Where a write lands in what a name holds (`Path`): through which members, outermost first — none,
 * the value itself — and whether one further below may be the one (`below`), where the code does
 * not say. `written-aliases.ts` follows a write through what holds its target by it.
 */

/** One member of a value whose key the code does not say: an element, `box[key]`. */
export const ANY = '\0';

/** A key that names an element of an array by its place. */
export const INDEX = /^(?:0|[1-9]\d*)$/u;

/**
 * What a promise rejects with, as a member of it no code reads: what a `catch`'s callback is handed,
 * which `Promise.reject` alone answers of what it is handed (`language-answers.ts`).
 */
export const REJECTED = '\0rejected';

/** How many members a path keeps, at most; past them, any member below may be the one (`below`). */
const PATHS = { kept: 8 } as const;

/**
 * How the code goes on from a value, where the walk tells it: through the value's own members — of
 * a promise, the promise's own, not what it settles with (`own`) — or through what it settles with,
 * past an `await` (`settled`).
 */
type Reaching = 'own' | 'settled';

/** Where a write lands in what a name holds (see above). */
export interface Path {
  readonly keys: readonly string[];
  readonly below: boolean;
  /**
   * How the code goes on from the value itself (`Reaching`). Unsaid where the walk tells neither,
   * which reads a promise as what it settles with, in doubt: only `own` tells the walk the write
   * lands in a promise's own members.
   */
  readonly promise?: Reaching;
  /**
   * How the code goes on from each member's value the keys pass through, outermost first, as
   * `promise` says of the value itself: what the walk of aliases keeps as it steps out through a
   * member the code reads (`entered`), and tells again as it steps into a literal's member (`left`).
   * Unsaid past its end — and of any path another step makes, which keeps none.
   */
  readonly members?: readonly (Reaching | undefined)[];
  /**
   * Of a write into what `Object` makes of a value it is handed, `Object(text)`: how many of the
   * keys, innermost, the write reads in the box `Object` makes — the keys before them reach the
   * value it boxes. Of a primitive the box is an object of its own making, which holds nothing the
   * value's holder does (`boxedIn`, and the base's `freshPrimitiveBox`); of an object, `Object`
   * answers the object itself.
   */
  readonly boxed?: number;
}

/** How a path's text writes each value's reaching (`pathKey`). */
const REACHING_TEXT = { own: 'o', settled: 's' } as const;

/**
 * `path` as text, how the code goes on from each value and what `Object` boxes too: what a walk keeps
 * a reach and a visit by.
 */
export function pathKey(path: Path): string {
  const below = path.below ? '\u{2}' : '';
  const values = [path.promise, ...(path.members ?? [])];
  const told = values.map((each) => (each === undefined ? '-' : REACHING_TEXT[each])).join('');
  const said = values.some((each) => each !== undefined) ? `\u{3}${told}` : '';
  const boxed = path.boxed === undefined ? '' : `\u{4}${String(path.boxed)}`;
  return `${path.keys.join('\u{1}')}${below}${said}${boxed}`;
}

/**
 * A path of `keys`, its value and members reached as `promise` and `members` say, and the box it
 * lands in (see above): none of more keys than the path keeps.
 */
function reaching(
  {
    below,
    boxed,
    keys,
  }: { readonly below: boolean; readonly boxed?: number | undefined; readonly keys: Path['keys'] },
  promise: Reaching | undefined,
  members: readonly (Reaching | undefined)[],
): Path {
  let end = Math.min(members.length, keys.length);
  while (end > 0 && members[end - 1] === undefined) {
    end -= 1;
  }
  const told = {
    ...(end > 0 && { members: members.slice(0, end) }),
    ...(boxed !== undefined && boxed <= keys.length && { boxed }),
  };
  return promise === undefined ? { below, keys, ...told } : { below, keys, promise, ...told };
}

/** `path`, the code going on from the value itself as `promise` says: unsaid, of `undefined`. */
export function reachedAs(path: Path, promise: Reaching | undefined): Path {
  return path.promise === promise ? path : reaching(path, promise, path.members ?? []);
}

/** The value itself: what a write into it changes, `target.last = …` of `target`. */
export const ITSELF: Path = Object.freeze({ below: false, keys: [] });

/** Anything within the value, the value itself among it: what a function handed it may change. */
export const WITHIN: Path = Object.freeze({ below: true, keys: [] });

/** `path`, of a value reached through its member `key`. */
export function under(key: string, path: Path): Path {
  const keys = [key, ...path.keys];
  return keys.length > PATHS.kept
    ? { below: true, keys: keys.slice(0, PATHS.kept) }
    : { below: path.below, keys };
}

/** `path` past its outermost member: what it lands on of that member's value. */
function past(path: Path): Path {
  return path.keys.length === 0 ? path : { below: path.below, keys: path.keys.slice(1) };
}

/** Whether `path` lands on the value itself alone: a fresh value's, which holds nothing else. */
export function isItself(path: Path): boolean {
  return path.keys.length === 0 && !path.below;
}

/**
 * Where `path`, landing in a container, lands in an element of it: past its outermost member, or
 * anywhere within, where it may be any.
 */
export function inElement(path: Path): Path {
  return path.keys.length === 0 ? WITHIN : past(path);
}

/**
 * `path`, of a value whose member `key` the code reads, which `path` lands in: the member the
 * value's own (`own`), and the member's value reached as `path` says of the value it starts at.
 * `under` and `inElement` keep how the code reaches no value, where the walk tells it not: a step
 * of the language's that hands an element on as it is reads it so (`entered`, `left`), and one
 * that settles it first — `Promise.all`'s, a `for await`'s — says so (`settledElement`).
 */
export function entered(key: string, path: Path): Path {
  const next = under(key, path);
  // The keys the box reads stay the innermost ones, but where the path keeps fewer than it read.
  const whole = next.keys.length > path.keys.length;
  const boxed = whole ? path.boxed : undefined;
  return reaching({ ...next, boxed }, 'own', [path.promise, ...(path.members ?? [])]);
}

/**
 * `path`, landing in what a value settles with, of a container whose element the value is — what
 * the language settles before it answers it or hands it on: an element `Promise.all` is handed, an
 * element a `for await` loops over — reached through the element (`entered`), past an `await`.
 */
export function settledElement(path: Path): Path {
  return entered(ANY, reachedAs(path, 'settled'));
}

/**
 * Where `path` lands in the value of its outermost member, which holds it as it is — a literal's
 * member — reached as `path` says of that member's value (`entered`); anywhere within, past no
 * member.
 */
export function left(path: Path): Path {
  if (path.keys.length === 0) {
    return WITHIN;
  }
  const [promise, ...members] = path.members ?? [];
  const { below, boxed } = path;
  return reaching({ below, boxed, keys: path.keys.slice(1) }, promise, members);
}

/** `path` past its `count` outermost members, as `left` steps past each. */
export function leftOf(path: Path, count: number): Path {
  let rest = path;
  for (let at = 0; at < count; at += 1) {
    rest = left(rest);
  }
  return rest;
}

/**
 * `path`, landing in what `Object` makes of the value it is handed: a box of every key the path
 * reads, of a primitive; the value itself, of an object (`Path['boxed']`).
 */
export function boxedIn(path: Path): Path {
  return reaching({ ...path, boxed: path.keys.length }, path.promise, path.members ?? []);
}
