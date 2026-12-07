import {
  type Node,
  isGetAccessorDeclaration,
  isPrivateIdentifier,
  isSetAccessorDeclaration,
} from 'typescript/ast';

import { methodBodies } from './method-bodies.ts';

interface MethodUncertainty {
  /** Where an unknown name may be supplied, the names proved despite it. */
  readonly known: ReadonlySet<string> | undefined;
  /** Written names whose implementations remain unresolved. */
  readonly unread: ReadonlySet<string>;
}

type MethodMap = ReadonlyMap<string, unknown>;
type Methods = ReadonlyMap<string, Node | readonly Node[]>;
const UNCERTAIN = new WeakMap<MethodMap, MethodUncertainty>();
const NO_NAMES: ReadonlySet<string> = new Set();

/** The unresolved names and any open-ended uncertainty retained by an existing map. */
export function methodUncertaintyOf(methods: MethodMap): MethodUncertainty | undefined {
  return UNCERTAIN.get(methods);
}

/** Record fixed unresolved entries and, where `known` is supplied, an unknown name. */
export function uncertainMethods(
  methods: MethodMap,
  known: ReadonlySet<string> | undefined,
  unread: ReadonlySet<string> = NO_NAMES,
): void {
  if (known === undefined && unread.size === 0) {
    UNCERTAIN.delete(methods);
    return;
  }
  UNCERTAIN.set(methods, {
    known: known === undefined ? undefined : new Set(known),
    unread: new Set(unread),
  });
}

/** Whether a map has any method whose implementation remains opaque. */
export function hasUnknownMethods(methods: MethodMap): boolean {
  return UNCERTAIN.has(methods);
}

/**
 * Whether a fixed unresolved entry, a private accessor or an unknown name can determine the selected
 * implementation.
 */
export function unknownMethod(methods: Methods, name: string): boolean {
  const entry = methods.get(name);
  if (
    entry !== undefined &&
    methodBodies(entry).some((body) => {
      return (
        (isGetAccessorDeclaration(body) || isSetAccessorDeclaration(body)) &&
        isPrivateIdentifier(body.name)
      );
    })
  )
    return true;
  const state = UNCERTAIN.get(methods);
  return (
    state !== undefined &&
    (state.unread.has(name) || (state.known !== undefined && !state.known.has(name)))
  );
}

/** A union remains uncertain wherever any source map leaves the selected method unknown. */
export function combinedUncertainty(methods: MethodMap, candidates: readonly Methods[]): void {
  let proven: ReadonlySet<string> | undefined;
  const unread = new Set<string>();
  for (const candidate of candidates) {
    const state = UNCERTAIN.get(candidate);
    if (state === undefined) continue;
    proven ??= state.known;
    for (const key of state.unread) unread.add(key);
  }
  if (proven !== undefined) {
    const known = new Set(
      [...proven].filter((key) => candidates.every((candidate) => !unknownMethod(candidate, key))),
    );
    uncertainMethods(methods, known, unread);
  } else if (unread.size > 0) {
    uncertainMethods(methods, undefined, unread);
  }
}

/** Method selectors whose implementation or absence is proven in this map. */
export function knownMethodNames(methods: MethodMap): ReadonlySet<string> {
  const state = UNCERTAIN.get(methods);
  if (state?.known !== undefined) return state.known;
  const known = new Set(methods.keys());
  const unread = state?.unread ?? NO_NAMES;
  for (const key of unread) known.delete(key);
  return known;
}
