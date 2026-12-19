import { readUntracked } from './context.ts';

/**
 * What the application's code may read that no commit announces the change of — the clock, chance,
 * another service — watched while the authority renders: inside a render every visitor is to
 * share, such a read makes the render the request's (`Call.requestBound`), for the authority renders
 * it for each request instead; inside a session's render, it is noted by its name
 * (`Call.untracked`), which makes the render timed. It answers as it always does; nothing is
 * refused. The compile refuses the plain cases at build time; this is what holds where a library
 * reads one for the application.
 *
 * Each global is wrapped once per isolate, by its own key, and only notes a read inside a render:
 * any other code, the authority's own included, reads it as before. A session's render notes
 * besides a date made of no argument, `new Date()`, and `Date()`, which answers the time as text.
 * Neither binds a shared render to the request, as neither did before; a shared child's call notes
 * it all the same, for the session's view that embeds what the child rendered to be timed. A date
 * of a value reads no clock. The
 * framework's own reads of the clock inside a render (`ownTime`) are noted by neither: those by
 * which its client tells when to ask a database again (`ownNow`), and the engine's clock, by which
 * a session's expiry is judged as the code reads its user. Nor is what the database client reads
 * as the framework's client runs a render's statement (`clientsOwn`, `./context.ts`).
 */

const INSTALLED = Symbol.for('arkorlab.reactive-state.untracked');
/**
 * Whether the framework reads the clock now (`ownNow`): of the isolate, as `INSTALLED` is, so that
 * the watch of one copy of this module sees the read of another — an application's bundle and the
 * authority's may each hold one.
 */
const OWN_READ = Symbol.for('arkorlab.reactive-state.own-clock');

type Holder = Record<PropertyKey, unknown>;

/** Notes a read of the clock, `what`, but where the framework reads one of its own (`ownTime`). */
function readClock(what: string, bound: string | null): void {
  if ((globalThis as unknown as Holder)[OWN_READ] !== true) {
    readUntracked(what, bound);
  }
}

/**
 * Wraps `holder[name]`, a function, to note a read of `what` inside a render: of a clock
 * (`clock`) — `Date.now()`, `performance.now()` — none the framework reads itself.
 */
function watch(holder: Holder | undefined, name: string, what: string, clock = false): void {
  const original = holder?.[name];
  if (holder === undefined || typeof original !== 'function') {
    return;
  }
  function watched(this: unknown, ...args: unknown[]): unknown {
    if (clock) readClock(what, what);
    else readUntracked(what);
    return Reflect.apply(original as (...given: unknown[]) => unknown, this, args);
  }
  Object.defineProperty(holder, name, { configurable: true, value: watched, writable: true });
}

/** Whether `descriptor` is of a value that may be given another: writable, or configurable. */
function replaceable(descriptor: PropertyDescriptor | undefined): descriptor is PropertyDescriptor {
  return (
    descriptor !== undefined &&
    'value' in descriptor &&
    (descriptor.writable === true || descriptor.configurable === true)
  );
}

/**
 * Puts in the place of the global `Date` one that notes, in a session's render, a date of no
 * argument and `Date()` (`readClock`), and is the platform's in every other way: each date it makes
 * is the platform's, made by it — a subclass's of the subclass — of its prototype, whose
 * `constructor` names the watched one, so that `date.constructor === Date` holds as before; its
 * `length`, `name` and `prototype` are the platform's, its statics (`Date.now`, `Date.parse`,
 * `Date.UTC`) the platform's own properties, which it inherits, and it reads as native code
 * (`function () { [native code] }`). A bound function, not a proxy: a proxy costs each date made
 * anywhere in the isolate several times what making it does, and this a check of how many
 * arguments it was given — a subclass's date two to three times what one of a subclass of the
 * platform's costs. What tells them apart is reflection alone: the watched `Date`'s prototype is
 * the platform's `Date`, and its statics are not its own keys. A `Date` whose prototype names
 * another — a test's fake clock — is left as it is.
 */
function watchDate(shared: Holder): void {
  const found = shared['Date'];
  const global = Object.getOwnPropertyDescriptor(shared, 'Date');
  if (typeof found !== 'function' || !replaceable(global)) return;
  const prototype: unknown = found.prototype;
  if (typeof prototype !== 'object' || prototype === null) return;
  const named = Object.getOwnPropertyDescriptor(prototype, 'constructor');
  if (!replaceable(named) || named.value !== found) return;
  // The platform's, as its prototype names it.
  const native = found as DateConstructor;
  function made(...args: unknown[]): unknown {
    // None where it is called, not constructed — which its type does not say.
    const target: unknown = new.target;
    if (target === undefined) {
      readClock('Date()', null);
      return native();
    }
    if (args.length === 0) readClock('new Date()', null);
    const date = Reflect.construct(native, args) as Date;
    if (target === made) return date;
    // A subclass's: given its prototype once made, as the platform reads it after the date's value
    // — of the platform's own where it is no object. `Reflect.construct` of the subclass as the
    // date's constructor costs several times more.
    const own: unknown = Reflect.get(new.target, 'prototype');
    if (typeof own === 'function' || (typeof own === 'object' && own !== null)) {
      Object.setPrototypeOf(date, own);
    }
    return date;
  }
  made.prototype = prototype;
  const watched = made.bind(globalThis);
  // The statics are the platform's own, inherited, of no copy: a spy of one made before the watch,
  // and its restoring, are of the one property they always were; one made after it, and a write
  // through the watched `Date`, stand over it until they are undone.
  Object.setPrototypeOf(watched, native);
  // As the platform's are: not written, not enumerated; its prototype not configured either.
  Object.defineProperties(watched, {
    length: { configurable: true, value: native.length },
    name: { configurable: true, value: native.name },
    prototype: { value: prototype },
  });
  Object.defineProperty(prototype, 'constructor', { ...named, value: watched });
  Object.defineProperty(shared, 'Date', { ...global, value: watched });
}

/**
 * What `clock` answers, a clock the framework reads for its own bookkeeping, which no render's
 * answer holds: the watch does not note it — the engine's clock, which a session's expiry is judged
 * by as a render reads the session's user, whether the engine was given one or reads the
 * platform's. The call awaits nothing, so no other render, promise or timer runs while it does.
 * Of what runs within it the watches of the clock alone are excused, on both channels —
 * `Date.now()`, `performance.now()`, and a date of no argument or `Date()` such a clock makes:
 * whatever else it reads beside the time is noted as ever.
 */
export function ownTime(clock: () => number): number {
  const shared = globalThis as unknown as Holder;
  const outer = shared[OWN_READ];
  shared[OWN_READ] = true;
  try {
    return clock();
  } finally {
    shared[OWN_READ] = outer;
  }
}

/** The time, as the global `Date.now` answers it as it is called. */
function platformNow(): number {
  return Date.now();
}

/**
 * The time, as `Date.now()` answers it — a test's spy of it too — read by the framework for its own
 * bookkeeping (`ownTime`). What runs within it is whatever stands in `Date.now`'s place: the
 * platform's clock through the watch, a test's spy, or a clock an application put there.
 */
export function ownNow(): number {
  return ownTime(platformNow);
}

/**
 * Watches the reads of the request nothing tracks, once for the isolate: `Date.now` of the
 * platform's `Date`, whose statics the watched `Date` inherits.
 */
export function watchUntracked(): void {
  const shared = globalThis as unknown as Holder;
  if (shared[INSTALLED] === true) {
    return;
  }
  shared[INSTALLED] = true;
  const crypto = shared['crypto'] as Holder | undefined;
  watch(shared, 'fetch', 'fetch()');
  watch(shared['Date'] as Holder | undefined, 'now', 'Date.now()', true);
  watchDate(shared);
  watch(shared['Math'] as Holder | undefined, 'random', 'Math.random()');
  watch(crypto, 'randomUUID', 'crypto.randomUUID()');
  watch(crypto, 'getRandomValues', 'crypto.getRandomValues()');
  watch(shared['performance'] as Holder | undefined, 'now', 'performance.now()', true);
}
