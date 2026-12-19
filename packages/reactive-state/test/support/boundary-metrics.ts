import { byCodeUnits } from '../../src/compiler/splice.ts';
import type { BoundaryDescription, ClientUnit, Given } from './boundary-description.ts';
import { renamingExists, unitGraph } from './boundary-renaming.ts';
import { distinct } from './boundary-syntax.ts';

/**
 * What a boundary costs, measured of its description alone (`boundary-description.ts`): what
 * crosses to the browser, how much JSX becomes client code, and how much may render again when one
 * state changes — of the part, or one a unit declares that the browser alone holds; and whether two
 * descriptions draw the same boundary, whatever their units and the states they declare are named,
 * in whatever order, and however their tags are spaced — who renders whom, which unit each client
 * names, and which unit declares how many states of which kind, kept (`boundary-renaming.ts`).
 */

/** What a boundary costs. */
export interface BoundaryMetrics {
  /** The props that cross: how many, and whether a whole map of them is handed. */
  readonly props: { readonly count: number; readonly whole: boolean };
  /** How many of the part's states cross. */
  readonly states: number;
  /** How many elements the client module writes. */
  readonly jsx: number;
  /**
   * Of each state, how many elements may render again when it changes: those of each unit that
   * subscribes to it or declares it, and of each unit such a unit renders, each unit counted once.
   * A state of the part is named by its key, one a unit declares by its binding.
   */
  readonly extent: Readonly<Record<string, number>>;
}

/** What crosses to the browser: what the view hands each client, or the host the client. */
function handed(description: BoundaryDescription): readonly Given[] {
  const { host, view } = description;
  return host === undefined ? (view?.clients.map(({ given }) => given) ?? []) : [host];
}

/** The states `unit` declares that the browser alone holds: the framework's, then React's. */
function declared(unit: ClientUnit): readonly string[] {
  return [...unit.locals, ...unit.natives];
}

/** Whether `unit` renders again of itself when the state `key` changes. */
function changesWith(unit: ClientUnit, key: string): boolean {
  return unit.subscribes.includes(key) || declared(unit).includes(key);
}

/**
 * The states `description`'s units declare. Each is declared once and is none of the part's,
 * `ofPart`, as a compile writes them, of a component's names: one of two would take another's
 * measure.
 */
function declaredStates(
  description: BoundaryDescription,
  ofPart: ReadonlySet<string>,
): readonly string[] {
  const states = description.units.flatMap((unit) => declared(unit));
  const twice = states.find((state, at) => states.indexOf(state) !== at || ofPart.has(state));
  if (twice !== undefined) {
    const { component } = description;
    throw new Error(`${component}: two states are named ${twice}, and would share one measure.`);
  }
  return states;
}

/** How many elements may render again when the state `key` changes. */
function extentOf(key: string, units: ReadonlyMap<string, ClientUnit>): number {
  const reached = new Set<string>();
  const pending = [...units.values()].filter((unit) => changesWith(unit, key));
  for (let unit = pending.pop(); unit !== undefined; unit = pending.pop()) {
    if (reached.has(unit.name)) continue;
    reached.add(unit.name);
    for (const name of unit.renders) {
      const rendered = units.get(name);
      if (rendered !== undefined) pending.push(rendered);
    }
  }
  let elements = 0;
  for (const name of reached) elements += units.get(name)?.elements.length ?? 0;
  return elements;
}

/** What `description`'s boundary costs. */
export function boundaryMetrics(description: BoundaryDescription): BoundaryMetrics {
  const { part, units } = description;
  const givens = handed(description);
  let count = 0;
  for (const given of givens) {
    count += given.props === 'all' ? part.props.length : given.props.length;
  }
  const byName = new Map(units.map((unit) => [unit.name, unit]));
  const subscribed = distinct([...part.states, ...units.flatMap((unit) => unit.subscribes)]);
  const keys = [...subscribed, ...declaredStates(description, new Set(subscribed))];
  return {
    extent: Object.fromEntries(keys.map((key) => [key, extentOf(key, byName)])),
    jsx: units.reduce((sum, unit) => sum + unit.elements.length, 0),
    props: { count, whole: givens.some((given) => given.props === 'all') },
    states: givens.some((given) => given.states) ? part.states.length : 0,
  };
}

/** `values` as a multiset. */
function bag(values: readonly string[]): readonly string[] {
  return values.toSorted(byCodeUnits);
}

/** Tags as a multiset, each without white space. */
function tags(values: readonly string[]): readonly string[] {
  return bag(values.map((value) => value.replaceAll(/\s+/gu, '')));
}

/** `given`, its props as a multiset. */
function givenKey(given: Given): string {
  const props = given.props === 'all' ? 'all' : bag(given.props);
  return JSON.stringify([props, given.states, given.slots]);
}

/**
 * What a unit holds itself, but for its name, the units it renders, and the bindings of the states
 * it declares: how many of each kind, which a consistent renaming keeps — no other unit names them.
 */
function unitKey(unit: ClientUnit): string {
  return JSON.stringify([
    bag(unit.subscribes),
    bag(unit.resolves),
    unit.locals.length,
    unit.natives.length,
    bag(unit.props),
    tags(unit.elements),
    bag(unit.slots),
    bag(unit.sites),
    bag(unit.receives),
  ]);
}

/**
 * What `description`'s boundary is outside its units' relations, but for names, order and white
 * space: its entry, what the host hands, the part, what the view renders itself and hands, and how
 * many units of what contents the client module holds.
 */
function boundaryKey(description: BoundaryDescription): string {
  const { entry, host, part, units, view } = description;
  return JSON.stringify({
    entry,
    host: host && givenKey(host),
    part: [bag(part.props), bag(part.states), bag(part.slots), bag(part.sites)],
    units: bag(units.map((unit) => unitKey(unit))),
    view: view && {
      clients: bag(view.clients.map(({ given }) => givenKey(given))),
      elements: tags(view.elements),
      props: bag(view.props),
      slots: bag(view.slots),
    },
  });
}

/**
 * Whether `a` and `b` draw the same boundary: whether some renaming of `a`'s units onto `b`'s
 * makes them alike, but for the order of units and white space in tags — each unit's contents,
 * which units each renders, and which unit each client of the view, or of the host, names with
 * what it hands it (`boundary-renaming.ts`).
 */
export function sameBoundary(a: BoundaryDescription, b: BoundaryDescription): boolean {
  if (boundaryKey(a) !== boundaryKey(b)) return false;
  const first = unitGraph(a, unitKey, givenKey);
  const second = unitGraph(b, unitKey, givenKey);
  return first !== undefined && second !== undefined && renamingExists(first, second);
}
