import type { PropertyPaths } from '../program.ts';

/** A null edge selects every element of an array. An observed value may also be null or absent. */
export type Key = string | null;
export type Demand = ReadonlyMap<Key, Demand>;
export const whole: Demand = new Map();
export const observed: Demand = new Map();

export function field(key: Key, demand: Demand): Demand {
  return new Map([[key, demand]]);
}

/** A use of the whole value dominates every more specific use. */
const MAX_MERGES = 512;
export function union(left: Demand, right: Demand): Demand {
  return merged(left, right, { left: MAX_MERGES });
}

function merged(left: Demand, right: Demand, budget: { left: number }): Demand {
  if (left === right) return left;
  if (left === whole || right === whole) return whole;
  if (left === observed) return right;
  if (right === observed) return left;
  budget.left -= 1;
  if (budget.left < 0) return whole;
  const both = new Map(left);
  for (const [key, value] of right) {
    const prior = both.get(key);
    both.set(key, prior === undefined ? value : merged(prior, value, budget));
  }
  return both;
}

/** What the consumer of an object literal needs from the expression at one of its keys. */
export function member(demand: Demand, key: Key): Demand {
  if (demand.has(null)) return whole;
  if (demand === whole || demand === observed) return demand;
  return demand.get(key) ?? observed;
}

const MAX_PATHS = 128;
const MAX_DEPTH = 24;

function mixedArray(demand: ReadonlyMap<Key, Demand>): boolean {
  if (!demand.has(null)) return false;
  for (const key of demand.keys()) if (key !== null && key !== 'length') return true;
  return false;
}

/** Emit an array mask only for unambiguous array uses; array length is intrinsic. */
function collect(demand: Demand, path: readonly Key[], paths: Key[][]): boolean {
  if (path.length > MAX_DEPTH || paths.length >= MAX_PATHS) return false;
  if (demand === whole || demand === observed || mixedArray(demand)) {
    if (path.length === 0) return false;
    paths.push([...path]);
    return true;
  }
  for (const [key, child] of demand) {
    if (key === 'length' && demand.has(null)) continue;
    if (!collect(child, [...path, key], paths)) return false;
  }
  return true;
}

export function pathsOf(props: ReadonlyMap<string, Demand>): PropertyPaths {
  const entries: [string, Key[][]][] = [];
  for (const [name, demand] of props) {
    const paths: Key[][] = [];
    if (collect(demand, [], paths) && paths.length > 0) entries.push([name, paths]);
  }
  return Object.fromEntries(entries);
}
