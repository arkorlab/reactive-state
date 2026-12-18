import { isDeepStrictEqual } from 'node:util';
import { compileFunction } from 'node:vm';

import type { Drawn } from './drawn-modules.ts';
import { TAKEN } from './drawn-values.ts';

/**
 * Which constants a module drawn at random changes as its function is called (`changedBy`): the module
 * is loaded and called in Node, beside code that writes into whatever the module handed it, as it
 * loaded or was called, and into what each call answers, as a caller of the application's may.
 */

/** What a module drawn makes, loaded. */
interface Loaded {
  /** The constants by name, as they stand. */
  readonly constants: Readonly<Record<string, unknown>>;
  readonly f: (on: boolean, key: string, none: undefined) => Promise<unknown>;
}

/** How many rounds the loops of one call make at most: one over a list it adds to has no end. */
const ROUNDS = { most: 200 } as const;

/** What each call is made of: whether it goes one way or the other, and a key of each constant's. */
const CALLS = [
  [true, 'a'],
  [false, 'b'],
  [true, 'b'],
] as const;

/** React's hooks, as a server's render answers them. */
const HOOKS = {
  useDeferredValue: (value: unknown) => value,
  useMemo: (make: () => unknown) => make(),
  useReducer: (_reduce: unknown, start: unknown) => [start],
  useRef: (current: unknown) => ({ current }),
  useState: (start: unknown) => [typeof start === 'function' ? (start as () => unknown)() : start],
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
};

/** Whether `value` is one that may hold others: an object, or a function, by its members. */
function isHolder(value: unknown): value is Readonly<Record<string, unknown>> {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

/** A copy of `value` as it stands, to compare it with: of a function, what it holds by its members. */
function copyOf(value: unknown): unknown {
  if (!isHolder(value)) {
    return value;
  }
  if (value instanceof Map || value instanceof Set) {
    return [...value].map((each) => copyOf(each));
  }
  return Array.isArray(value)
    ? value.map((each) => copyOf(each))
    : Object.fromEntries(Object.entries(value).map(([name, each]) => [name, copyOf(each)]));
}

/**
 * Writes into everything `value` reaches: what whoever is handed it may do. A function is given no
 * member, which the rule does not follow a function to (its known limits).
 */
function spoil(value: unknown, seen = new Set<unknown>()): void {
  if (!isHolder(value) || seen.has(value)) {
    return;
  }
  seen.add(value);
  const held: Iterable<unknown> =
    value instanceof Map || value instanceof Set ? value : Object.values(value);
  for (const each of held) {
    spoil(each, seen);
  }
  if (typeof value === 'function') {
    return;
  }
  if (value instanceof Map) {
    value.set('spoilt', true);
  } else if (value instanceof Set) {
    value.add('spoilt');
  } else if (Array.isArray(value) && Object.isExtensible(value)) {
    value.push('spoilt');
  } else {
    Reflect.set(value, 'spoilt', true);
  }
}

/**
 * The modules of `drawn` loaded as one, of no types; what it hands on goes to `sink`. A document it
 * loads as it runs is one value of its text, a constant of its name.
 */
function loaded(drawn: Drawn, sink: (value: unknown) => void, tick: () => void): Loaded {
  const { constants, sources } = drawn;
  const documents = new Map(
    Object.entries(sources).flatMap(([name, text]) =>
      name.endsWith('.json') ? [[name, JSON.parse(text) as unknown] as const] : [],
    ),
  );
  const code = `${TAKEN}${sources['held.ts']}${sources['module.tsx']}`
    .replaceAll(/^import .*$/gmu, '')
    .replaceAll(/^export /gmu, '')
    .replaceAll(' as const', '')
    .replaceAll(/import\("\.\/([^"]+)"\)/gu, 'loadDocument("$1")');
  const loadDocument = (name: string): Promise<unknown> =>
    Promise.resolve({ default: documents.get(name) });
  // As the module loads, its code reads what its function is called with by globals of those names.
  const given = { ...HOOKS, key: 'a', loadDocument, none: undefined, on: true, sink, tick };
  const named = constants.filter((name) => !documents.has(name));
  const load = compileFunction(
    `'use strict';\n${code}\nreturn { constants: { ${named.join(', ')} }, f };`,
    Object.keys(given),
  ) as (...given: readonly unknown[]) => Loaded;
  const made = load(...Object.values(given));
  return { constants: { ...made.constants, ...Object.fromEntries(documents) }, f: made.f };
}

/**
 * The names of the constants of `drawn` that its function changes as it is called, or whoever it
 * hands them to, then or as it loaded: none of what it changes as it loads, nor of modules that do
 * not load, or are no program.
 */
export async function changedBy(drawn: Drawn): Promise<readonly string[]> {
  const handed: unknown[] = [];
  let left = 0;
  const sink = (value: unknown): void => {
    handed.push(value);
  };
  const tick = (): void => {
    left -= 1;
    if (left < 0) {
      throw new Error('a loop goes on');
    }
  };
  let modules: Loaded;
  try {
    modules = loaded(drawn, sink, tick);
  } catch {
    return [];
  }
  const { constants, f } = modules;
  const before = Object.entries(constants).map(([name, value]) => [name, copyOf(value)] as const);
  for (const [on, key] of CALLS) {
    left = ROUNDS.most;
    try {
      handed.push(await f(on, key, undefined));
    } catch {
      // What it changed before it threw is changed.
    }
    spoil(handed);
  }
  return before.flatMap(([name, was]) =>
    isDeepStrictEqual(copyOf(constants[name]), was) ? [] : [name],
  );
}
