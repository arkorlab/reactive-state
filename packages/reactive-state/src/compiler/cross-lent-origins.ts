import { isExpression, type Node } from 'typescript/ast';

import { ownCallerBefore } from './cross-calls.ts';
import { functionSources } from './cross-functions.ts';
import { callableReturnOrigins, dependencyOrigins } from './cross-write-returns.ts';
import type { Held, WriteReading } from './cross-write-types.ts';
import { lentValues, withinLending } from './native-prototype-lending.ts';
import { elementContext, returnedContext } from './write-call-returns.ts';
import { type HeldImport, rootedIn } from './write-import-origins.ts';
import { heldByValue } from './write-origins.ts';

/**
 * What a module lends an import the compile cannot follow — a package's — through a native
 * prototype (`lentValues`), resolved in the module that writes the lent value: of the value lent
 * where the member is read (`heldByValue`), of what a lent function answers where the member is
 * called (`callableReturnOrigins`), and of what a construction handed alone where a member call or
 * iteration asks for that (`memberCall`).
 */

/** The mark of a lent value an import the compile cannot follow is resolved through, in `seen`. */
const LENT_UNFOLLOWED = 'lent\0';

interface Resolving {
  readonly reading: WriteReading;
  readonly seen: Set<string>;
  readonly awaitedAt?: readonly number[];
}

type Follow = (held: HeldImport, from: string, resolving: Resolving) => readonly Held[];

/** The mark that distinguishes one lending query from another along `resolving.seen`. */
function lendingMark(lending: string, from: string, held: HeldImport): string {
  const { name, specifier } = held.imported;
  const kind = held.memberCall === true ? 'member' : 'value';
  const call =
    held.returned === undefined
      ? ''
      : JSON.stringify([held.returned, held.returnedElements === true, held.awaitedAt ?? []]);
  return [lending, kind, call, from, specifier, name, ...held.path].join('\0');
}

/** What calling a lent callable `value` at `rest` answers, in the module `file` that writes it. */
function lentCallOrigins(
  at: { readonly value: Node; readonly rest: readonly string[]; readonly file: string },
  held: HeldImport,
  resolving: Resolving,
  follow: Follow,
): readonly Held[] {
  const { functions, imports, opaque } = functionSources(at.value, at.rest);
  const allowed = functions.filter(
    (fn) => held.caller === undefined || !ownCallerBefore(fn, held.caller),
  );
  return [
    ...callableReturnOrigins(allowed, held, resolving, follow),
    ...(opaque ? dependencyOrigins([at.file], resolving.reading) : []),
    ...imports.flatMap((edge) => {
      return follow(
        { ...held, imported: edge.imported, path: edge.path, importer: at.file },
        at.file,
        resolving,
      );
    }),
  ];
}

/** What one lent value `value` contributes to an unfollowed import query (`lentToUnfollowed`). */
function lentValueOrigins(
  value: Node,
  query: { readonly held: HeldImport; readonly rest: readonly string[]; readonly from: string },
  resolving: Resolving,
  follow: Follow,
): readonly Held[] {
  const { held, rest, from } = query;
  const called = held.returned !== undefined;
  if (!called && !isExpression(value)) return [];
  const file = value.getSourceFile().fileName;
  const lending = `${LENT_UNFOLLOWED}${file}\0${value.pos}`;
  const mark = lendingMark(lending, from, held);
  const whole = (): readonly Held[] => [{ holder: file, name: '*', path: [] }];
  if (resolving.seen.has(mark)) return whole();
  resolving.seen.add(mark);
  try {
    return withinLending(
      value,
      () => {
        if (called) return lentCallOrigins({ value, rest, file }, held, resolving, follow);
        if (!isExpression(value)) return [];
        const scene = elementContext(returnedContext(), held.returnedElements === true);
        const origins = rootedIn(value, heldByValue(value, rest, scene));
        return origins.flatMap((each) => follow(each, file, resolving));
      },
      whole,
    );
  } finally {
    resolving.seen.delete(mark);
  }
}

/**
 * What a module lends a value of a package's, or of an import the compile cannot follow, of the
 * name `held` reads first (`lentValues`): through every prototype, as no own member of the name is
 * proven; each resolved in the module that writes it. A lent value may hold such an import again —
 * `Object.prototype.foo = pkg.foo` — so each lending, import and path is marked in `seen` while it
 * is resolved. Reached again beneath itself, or past as many lent values one beneath another as
 * every walk may resolve (`withinLending`), a value read is the module that writes it, whole:
 * never none.
 */
export function lentToUnfollowed(
  held: HeldImport,
  from: string,
  resolving: Resolving,
  handlers: { readonly followed: Follow; readonly keptFollowed: Follow },
): readonly Held[] {
  const [key, ...rest] = held.path;
  if (key === undefined) return [];
  const follow = held.memberCall === true ? handlers.keptFollowed : handlers.followed;
  return lentValues(resolving.reading.parse(from), undefined, key).flatMap((value) =>
    lentValueOrigins(value, { held, rest, from }, resolving, follow),
  );
}
