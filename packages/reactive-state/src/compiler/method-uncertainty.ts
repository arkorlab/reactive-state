import {
  type Node,
  isGetAccessorDeclaration,
  isPrivateIdentifier,
  isSetAccessorDeclaration,
} from 'typescript/ast';

import { methodBodies } from './method-bodies.ts';

type Methods = ReadonlyMap<string, Node | readonly Node[]>;

/** Method names proven after an opaque spread, for each source candidate map. */
const KNOWN = new WeakMap<ReadonlyMap<string, unknown>, ReadonlySet<string>>();

/** A candidate map whose other method names an opaque spread may supply or replace. */
export function uncertainMethods(
  methods: ReadonlyMap<string, unknown>,
  known: ReadonlySet<string>,
): void {
  KNOWN.set(methods, new Set(known));
}

/** Whether a map has any method whose implementation remains opaque. */
export function hasUnknownMethods(methods: ReadonlyMap<string, unknown>): boolean {
  return KNOWN.has(methods);
}

/** Whether an opaque spread may determine this method's effective implementation. */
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
  const known = KNOWN.get(methods);
  return known !== undefined && !known.has(name);
}

/** A union remains uncertain wherever any source map leaves the selected method unknown. */
export function combinedUncertainty(methods: Methods, candidates: readonly Methods[]): void {
  if (candidates.every((candidate) => !hasUnknownMethods(candidate))) return;
  const known = new Set(
    [...methods.keys()].filter((key) =>
      candidates.every((candidate) => !unknownMethod(candidate, key)),
    ),
  );
  uncertainMethods(methods, known);
}

/** Method selectors whose implementation or absence is proven in this map. */
export function knownMethodNames(methods: ReadonlyMap<string, unknown>): ReadonlySet<string> {
  return KNOWN.get(methods) ?? new Set(methods.keys());
}
