import { isExpression, type SourceFile } from 'typescript/ast';

import {
  boundThrough,
  type Construction,
  constructionOf,
  handedArguments,
} from './constructions.ts';
import { declaredName } from './cross-declarations.ts';
import {
  type Exported,
  exportedValue,
  exportsEquals,
  exportsOf,
  selectedExportPath,
  starredOf,
} from './cross-exports.ts';
import { lentToUnfollowed } from './cross-lent-origins.ts';
import { importedNativePath } from './cross-native-callables.ts';
import {
  dependencyOrigins,
  importedCallableSources,
  returnedOrigins,
} from './cross-write-returns.ts';
import type { Held, WriteReading } from './cross-writes.ts';
import { type Constructible, constructiblesOf } from './instance-fields.ts';
import { objectInputIndexReady, objectInputStable } from './native-object-input-writes.ts';
import { primitiveObjectInput } from './native-object-primitives.ts';
import { receiverSources } from './receiver-sources.ts';
import { isScript } from './typescript.ts';
import { awaitedContext, callableAnswers, elementContext } from './write-call-returns.ts';
import { constructorAnswers } from './write-construction-returns.ts';
import { heldInstanceClassFields, heldKeptActuals } from './write-instance-field-origins.ts';
import { heldAtTop, type HeldImport, heldByValue } from './write-origins.ts';

/** How many keys a call of a member reads off an export before the export is read whole. */
const MEMBER_KEYS = { bound: 8 } as const;

/** What finding where a name is held reads by, and what it has asked of each module: once each. */
interface Resolving {
  readonly reading: WriteReading;
  /** `file\0name` of each export asked for, `*` of a namespace. */
  readonly seen: Set<string>;
  readonly awaitedAt?: readonly number[];
}

/**
 * The imports an export of `sourceFile` holds of the keys `path` reads off it, and whether it holds
 * something of the module's own (`heldAtTop`).
 */
function heldByExport(
  exported: Exported,
  sourceFile: SourceFile,
  path: readonly string[],
  read: { readonly awaitedAt?: readonly number[]; readonly elements?: boolean } = {},
): { readonly imports: readonly HeldImport[]; readonly own: boolean } {
  const { awaitedAt = [], elements = false } = read;
  const scene = elementContext(awaitedContext(new Map(), awaitedAt), elements);
  const prefix = exported.path ?? [];
  if (
    prefix.some(
      (key, index) => key !== undefined && path[index] !== undefined && key !== path[index],
    )
  ) {
    return { imports: [], own: false };
  }
  const selected = path.slice(prefix.length);
  if (exported.imported !== undefined) {
    const origin: HeldImport = {
      imported: exported.imported,
      path: selected,
      ...(elements && { returnedElements: true as const }),
    };
    return { imports: [origin], own: false };
  }
  if (exported.local !== undefined) return heldAtTop(sourceFile, exported.local, selected, scene);
  const imports =
    exported.value === undefined
      ? []
      : heldByValue(exported.value, selectedExportPath(exported, selected), scene);
  return { imports, own: imports.every(({ fromCall }) => fromCall === true) };
}

/**
 * The modules that hold what `held`, an import of `importer`'s — or of the module whose code held
 * it (`HeldImport.importer`) — is, of the keys it reads off it; none where it is a package's.
 */
export function followed(
  held: HeldImport,
  importer: string,
  resolving: Resolving,
): readonly Held[] {
  const { imported, path } = held;
  // What a call answers whose callee the code does not follow whole: any holder the module reaches.
  if (held.unresolved === true) return dependencyOrigins([imported.specifier], resolving.reading);
  // An import of another module's code resolves where that code is written.
  const from = held.importer ?? importer;
  const constructors = held.objectConstructors;
  if (
    constructors !== undefined &&
    !constructors.every((source) => {
      const native = importedNativePath(source, resolving.reading);
      return native === 'Object';
    })
  )
    return [];
  const promises = held.promiseCallees;
  if (
    promises?.some(
      (source) => importedNativePath(source, resolving.reading) !== 'Promise.resolve',
    ) === true
  )
    return [];
  if (
    held.promiseBatches?.some(
      ({ source, method }) => importedNativePath(source, resolving.reading) !== `Promise.${method}`,
    ) === true
  )
    return [];
  if (freshPrimitiveBox(held, from, resolving)) return [];
  if (held.local === true) return [{ holder: imported.specifier, name: imported.name, path }];
  const target = resolving.reading.targetOf(imported.specifier, from);
  if (target === undefined) {
    return lentToUnfollowed(held, from, resolving, { followed, keptFollowed });
  }
  if (held.memberCall === true) return memberCallOrigins(held, from, resolving);
  if (held.constructedFields !== undefined) {
    return constructedFieldOrigins(held, from, resolving);
  }
  if (held.returned !== undefined) {
    return returnedOrigins(held, from, resolving, followed);
  }
  return originsOf(target, imported.name, resolving, path) ?? everyHeldBy(target, resolving);
}

/**
 * A call of a member of what another module holds (`write-member-call-origins.ts`): only what a
 * construction there hands, which the member keeps (`kept`), each followed from where it is
 * written; of a class another module declares, what the arguments of its construction here hold;
 * of what a helper of another module answers, what a construction it returns is handed, and what
 * the call hands it (`returnedOrigins`); none of what a module holds of its own.
 */
function memberCallOrigins(held: HeldImport, from: string, resolving: Resolving): readonly Held[] {
  if (held.constructedFields !== undefined)
    return constructedFieldOrigins(held, from, resolving, true);
  if (held.returned !== undefined) return returnedOrigins(held, from, resolving, keptFollowed);
  const target = resolving.reading.targetOf(held.imported.specifier, from);
  if (target === undefined) return [];
  const elements = held.returnedElements === true;
  return memberExportOrigins(
    { file: target, name: held.imported.name, path: held.path, elements },
    resolving,
  );
}

/**
 * What a call of a member keeps of the export `name` of `file`, at `path`: where the export leads
 * as `originsOf` reads it — a namespace's first key, `export =`, `export { name } from`, an import
 * exported again, `export * from` a module that exports it — of what each holds, what a member call
 * keeps alone (`keptFollowed`). An export asked again within one follow, or past `MEMBER_KEYS`
 * keys, is read whole, once.
 */
function memberExportOrigins(
  asked: {
    readonly file: string;
    readonly name: string;
    readonly path: readonly string[];
    /** Whether what the path ends at is read past itself: its elements. */
    readonly elements: boolean;
  },
  resolving: Resolving,
): readonly Held[] {
  const { file, name, path, elements } = asked;
  if (!isScript(file)) return [];
  const sourceFile = resolving.reading.parse(file);
  const whole = exportsEquals(sourceFile);
  const exportedName = whole ? 'export=' : name;
  const selectedPath =
    whole && name !== '*' && name !== 'default' && name !== 'export=' ? [name, ...path] : path;
  if (exportedName === '*') {
    const [first, ...rest] = selectedPath;
    return first === undefined
      ? []
      : memberExportOrigins({ file, name: first, path: rest, elements }, resolving);
  }
  // Asked again within one follow — of modules that read members of each other, whose keys grow
  // each lap — or past the bound, the export is read whole, its elements too: what any key holds.
  const site = `${file}\0${exportedName}\0member`;
  const again = resolving.seen.has(site) || selectedPath.length > MEMBER_KEYS.bound;
  const key = again ? `${site}\0whole` : site;
  if (resolving.seen.has(key)) return [];
  resolving.seen.add(key);
  const read = again ? { path: [], elements: true } : { path: selectedPath, elements };
  const candidates = sourceFile.statements
    .flatMap((statement) => exportsOf(statement))
    .filter((exported) => exported.name === exportedName);
  if (candidates.length > 0)
    return candidates
      .flatMap(
        (exported) =>
          heldByExport(exported, sourceFile, read.path, { elements: read.elements }).imports,
      )
      .flatMap((origin) => keptFollowed(origin, file, resolving));
  // `export * from` exports no default.
  if (exportedName === 'default') return [];
  return starredOf(sourceFile).flatMap((starred) => {
    const next = resolving.reading.targetOf(starred, file);
    return next === undefined
      ? []
      : memberExportOrigins({ file: next, name: exportedName, ...read }, resolving);
  });
}

/**
 * What a call of a member keeps of `origin`, read in `from`: what a construction hands, followed as
 * any origin; what another module holds, for that alone again; nothing `from` holds of its own.
 */
function keptFollowed(origin: HeldImport, from: string, resolving: Resolving): readonly Held[] {
  if (origin.kept === true) return followed(origin, from, resolving);
  return origin.local === true ? [] : followed({ ...origin, memberCall: true }, from, resolving);
}

/**
 * Imported constructed classes retain their instance field origins in their own source scope, and
 * the arguments their construction hands that the fields keep in the scope of the code that hands
 * them; of a call of a member (`kept`), those arguments alone.
 */
function constructedFieldOrigins(
  held: HeldImport,
  from: string,
  resolving: Resolving,
  kept = false,
): readonly Held[] {
  const sceneOf = () => {
    return Object.assign(
      new Map(),
      held.awaitedAt === undefined ? {} : { awaitedAt: held.awaitedAt },
      held.returnedElements === true ? { elements: true as const } : {},
    );
  };
  const construction =
    held.construction === undefined ? undefined : constructionOf(held.construction);
  const fieldsOf = (candidate: Constructible, made = construction): readonly Held[] => {
    const path = held.constructedFields ?? [];
    const own = kept
      ? []
      : heldInstanceClassFields(candidate, path, sceneOf(), heldByValue).flatMap((origin) =>
          followed(origin, candidate.getSourceFile().fileName, resolving),
        );
    const handed =
      made === undefined
        ? []
        : heldKeptActuals(
            candidate,
            { construction: made, path, scene: sceneOf() },
            heldByValue,
          ).flatMap(({ file, origins }) =>
            origins.flatMap((origin) => followed(origin, file, resolving)),
          );
    return [...own, ...handed];
  };
  const returnedFields = (() => {
    if (held.returned === undefined) return [];
    const classes = importedCallableSources(held, from, resolving.reading).flatMap((fn) => {
      return callableAnswers(fn, held.awaitedAt?.includes(0) === true).flatMap((answer) =>
        receiverSources(answer, held.returned ?? []).flatMap((value) => constructiblesOf(value)),
      );
    });
    return classes.flatMap((candidate) => fieldsOf(candidate));
  })();
  const target = resolving.reading.targetOf(held.imported.specifier, from);
  if (target === undefined) return returnedFields;
  const candidates =
    held.returned === undefined
      ? (originsOf(target, held.imported.name, resolving, held.path) ?? [])
      : returnedOrigins(held, from, resolving, followed);
  return [
    ...returnedFields,
    ...candidates.flatMap((each) => {
      if (!isScript(each.holder)) return [];
      const source = resolving.reading.parse(each.holder);
      const names =
        each.name === '*'
          ? source.statements.flatMap((statement) => exportsOf(statement).map((item) => item.name))
          : [each.name];
      return names.flatMap((name) => {
        const declared = declaredName(source, name) ?? exportedValue(source, name);
        if (declared === undefined) return [];
        return receiverSources(declared, each.path).flatMap((value) => {
          // A function a `.bind` there makes constructs the one it binds, its arguments first;
          // of a `.bind` the reader does not follow, any argument it or the construction is handed.
          const binding =
            construction === undefined || !isExpression(value)
              ? undefined
              : boundThrough(construction, value);
          if (binding === undefined)
            return constructiblesOf(value).flatMap((candidate) => fieldsOf(candidate));
          const { target: bound } = binding;
          // What a `.bind` the reader does not follow may construct keeps its own fields too.
          if (bound === undefined)
            return [
              ...handedOrigins(binding.construction, sceneOf(), resolving),
              ...possibleFields(binding.construction, fieldsOf),
              ...possibleAnswers(
                binding.construction,
                held.constructedFields ?? [],
                sceneOf(),
                resolving,
              ),
            ];
          return constructiblesOf(bound).flatMap((candidate) =>
            fieldsOf(candidate, binding.construction),
          );
        });
      });
    }),
  ];
}

/** What the function a `.bind` the reader does not follow may construct holds of its fields. */
function possibleFields(
  construction: Construction,
  fieldsOf: (candidate: Constructible, made?: Construction) => readonly Held[],
): readonly Held[] {
  const { possible } = construction;
  return possible === undefined
    ? []
    : constructiblesOf(possible).flatMap((candidate) => fieldsOf(candidate, construction));
}

/**
 * What the function a `.bind` the reader does not follow may construct answers explicitly
 * (`constructorAnswers`), at the keys `path` reads off the instance, followed from its module.
 */
function possibleAnswers(
  construction: Construction,
  path: readonly string[],
  scene: Parameters<typeof heldByValue>[2],
  resolving: Resolving,
): readonly Held[] {
  const { possible } = construction;
  return (possible === undefined ? [] : constructorAnswers(possible)).flatMap((answer) => {
    const file = answer.getSourceFile().fileName;
    return heldByValue(answer, path, scene).flatMap((origin) => followed(origin, file, resolving));
  });
}

/**
 * What every argument a construction hands holds (`handedArguments`), whole, each followed from
 * the module whose code hands it: what a target a `.bind` the reader does not follow makes may
 * keep.
 */
function handedOrigins(
  construction: Construction,
  scene: Parameters<typeof heldByValue>[2],
  resolving: Resolving,
): readonly Held[] {
  return handedArguments(construction).flatMap((handed) => {
    const file = handed.getSourceFile().fileName;
    return heldByValue(handed, [], scene).flatMap((origin) => followed(origin, file, resolving));
  });
}

/** Primitive boxing answers belong only to one completed compile-local effect index. */
const PRIMITIVE_BOXES = new WeakMap<WriteReading, Map<string, boolean>>();

/** Every original input must stay primitive despite startup or request-time writes to its source. */
function freshPrimitiveBox(held: HeldImport, from: string, resolving: Resolving): boolean {
  const path = held.objectInput;
  if (path === undefined || !objectInputIndexReady(resolving.reading)) return false;
  const { imported } = held;
  const target =
    held.local === true ? imported.specifier : resolving.reading.targetOf(imported.specifier, from);
  if (target === undefined) return false;
  const key = JSON.stringify([target, imported.name, path, held.local]);
  const cache = PRIMITIVE_BOXES.get(resolving.reading) ?? new Map<string, boolean>();
  PRIMITIVE_BOXES.set(resolving.reading, cache);
  if (cache.has(key)) return cache.get(key) === true;
  cache.set(key, false);
  const context = { ...resolving, seen: new Set<string>() };
  const candidates =
    held.local === true
      ? [{ holder: target, name: imported.name, path, local: true as const }]
      : originsOf(target, imported.name, context, path);
  const fresh =
    candidates !== undefined &&
    candidates.length > 0 &&
    candidates.every((candidate) => {
      return (
        objectInputStable(candidate, resolving.reading) &&
        primitiveObjectInput(candidate, resolving.reading)
      );
    });
  cache.set(key, fresh);
  return fresh;
}

/**
 * The modules that hold `name`, an export of `file`, of the keys `path` reads off it: `file`, where
 * it declares it; else where its export of it leads — `export { name } from`, an import exported
 * again, an object it is put in, `export * from` a module that exports it — and of a namespace
 * (`*`), the export its first key names, of the keys past it. None where `file` exports no `name`
 * the compile reads.
 */
export function originsOf(
  file: string,
  name: string,
  resolving: Resolving,
  path: readonly string[],
): readonly Held[] | undefined {
  if (!isScript(file)) {
    return [{ holder: file, name, path }];
  }
  const sourceFile = resolving.reading.parse(file);
  const whole = exportsEquals(sourceFile);
  const exportedName = whole ? 'export=' : name;
  const selectedPath =
    whole && name !== '*' && name !== 'default' && name !== 'export=' ? [name, ...path] : path;
  if (exportedName === '*') {
    const [first, ...rest] = selectedPath;
    const next = {
      ...resolving,
      ...(resolving.awaitedAt !== undefined && {
        awaitedAt: resolving.awaitedAt.filter((offset) => offset >= 1).map((offset) => offset - 1),
      }),
    };
    const of = first === undefined ? undefined : originsOf(file, first, next, rest);
    return of ?? everyHeldBy(file, resolving);
  }
  const asked = `${file}\0${exportedName}`;
  if (resolving.seen.has(asked)) {
    return undefined;
  }
  resolving.seen.add(asked);
  const candidates = sourceFile.statements
    .flatMap((statement) => exportsOf(statement))
    .filter((each) => each.name === exportedName);
  if (candidates.length > 0) {
    return (whole ? candidates : candidates.slice(0, 1)).flatMap((exported) => {
      const { imports, own } = heldByExport(exported, sourceFile, selectedPath, {
        ...(resolving.awaitedAt !== undefined && { awaitedAt: resolving.awaitedAt }),
      });
      return [
        ...(own ? [{ holder: file, name: exportedName, path: selectedPath }] : []),
        ...imports.flatMap((each) => followed(each, file, resolving)),
      ];
    });
  }
  // `export * from` exports no default.
  return exportedName === 'default'
    ? undefined
    : starredOrigins(sourceFile, { file, name: exportedName, path: selectedPath }, resolving);
}

/**
 * The modules that hold `name` of the first module `sourceFile`, of `file`, exports everything of
 * that has it, of the keys `path` reads off it.
 */
function starredOrigins(
  sourceFile: SourceFile,
  asked: { readonly file: string; readonly name: string; readonly path: readonly string[] },
  resolving: Resolving,
): readonly Held[] | undefined {
  const { file, name, path } = asked;
  const starred = starredOf(sourceFile);
  for (const from of starred) {
    const target = resolving.reading.targetOf(from, file);
    const found = target === undefined ? undefined : originsOf(target, name, resolving, path);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * Every module a namespace of `file` may hold what a write changes in: `file`, and each module it
 * exports anything of again, and so on.
 */
function everyHeldBy(file: string, resolving: Resolving): readonly Held[] {
  const asked = `${file}\0*`;
  if (resolving.seen.has(asked)) {
    return [];
  }
  resolving.seen.add(asked);
  const held: Held[] = [{ holder: file, name: '*', path: [] }];
  if (!isScript(file)) {
    return held;
  }
  const sourceFile = resolving.reading.parse(file);
  const exports = sourceFile.statements.flatMap((statement) => exportsOf(statement));
  for (const exported of exports) {
    for (const each of heldByExport(exported, sourceFile, []).imports) {
      held.push(...followed(each, file, resolving));
    }
  }
  for (const from of starredOf(sourceFile)) {
    const target = resolving.reading.targetOf(from, file);
    if (target !== undefined) {
      held.push(...everyHeldBy(target, resolving));
    }
  }
  return held;
}
