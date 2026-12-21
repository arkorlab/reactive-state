import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { parseSync } from 'rolldown/utils';
import { describe, expect, it } from 'vitest';

/**
 * The compiler's layers, by its value imports: the component pipeline reaches nothing that answers
 * of an application's code what its shape alone does not say, and asks what it needs through the
 * readings the loader holds (`readings.ts`, `Modules.readings`); so does the judgement of whether a
 * route's document may be shared, through the readings' `sharing`; nothing but the compile's entry,
 * `index.ts`, imports the loader. The graph is read of the sources as they are written, with no
 * compile: an `import type`, and an import whose names are all types, is no edge, as no code of it
 * runs; an `export … from` is one, and so is an `import()` of a literal. What the readings ask and
 * answer is written of no type of what answers either, so that other code may answer them: of them
 * alone, a second graph counts every import, a type's too. And a route middleware is read and split by the readings alone
 * (`middleware.ts`). The closed rules' answers of sharing (`closed-sharing.ts`) reach their rules
 * (`RULES`) alone, and the walk of the facts past a call (`PAST`), of no code: each of those reaches
 * neither the loader nor what reads past a module for it, nor does a closed rule of the readings
 * (`READING_RULES`: of what a state starts of, `closed-json.ts`, and of what both parts of a route
 * middleware bind, `closed-middleware.ts`, which reads the language's methods by the lists of the rule
 * of what a module keeps, `closed-kept-lists.ts`), whose every module is listed, nor that of a
 * `shared` module (`SHARED_RULE`), which answers by those of sharing: the compile answers by each.
 *
 * One path at run time is none of the graph's, and stays as it is: `isReactUseState`
 * (`browser-only.ts`) reads other modules' exports through the reader `index.ts` registers for each
 * `Modules` (`rememberStateImports` of `react-state-exports.ts`), which it finds by the parse it is
 * asked of (`source-modules.ts`, `renderHookImports` of `react-state-imports.ts`).
 */

const COMPILER = path.resolve(import.meta.dirname, '../src/compiler');

/** The component pipeline's entries: what a compile writes outputs by. */
const ENTRIES = [
  'compile.ts',
  'emit-app.ts',
  'emit-authority.ts',
  'emit-hooks.ts',
  'emit-host.ts',
  'emit-live-host.ts',
  'emit-root.ts',
  'emit-routes.ts',
  'emit-view.ts',
  'emit-clients.ts',
  'host.ts',
  'hooks.ts',
  'operation-modules.ts',
  'client-plan.ts',
  'projected-hooks.ts',
  'property-consumers.ts',
  'no-authority-compile.ts',
  'compile-files.ts',
  'output-sink.ts',
  'write-outputs.ts',
  'boundary-plan.ts',
  'boundary-plan-adapters.ts',
  'boundary-plan-children.ts',
  'boundary-printing.ts',
  'print-boundary.ts',
  'print-boundary-handed.ts',
  'print-boundary-units.ts',
  'print-boundary-view.ts',
  'client-lines.ts',
  'boundary-legality.ts',
  'boundary-legality-admission.ts',
  'boundary-legality-inert.ts',
  'boundary-legality-order.ts',
  'boundary-legality-positions.ts',
  'boundary-legality-printing.ts',
  'boundary-legality-reading.ts',
  'boundary-legality-registration.ts',
  'boundary-legality-renders.ts',
  'boundary-legality-scope.ts',
  'boundary-legality-tree.ts',
  'boundary-legality-view.ts',
  'plan-boundary.ts',
  'plan-boundary-claim.ts',
  'plan-boundary-cut.ts',
  'plan-boundary-inputs.ts',
  'plan-boundary-measures.ts',
  'plan-boundary-private.ts',
  'plan-boundary-units.ts',
] as const;

/** The loader, which holds what answers the readings, and the judgement of routes. */
const SENTINELS = ['modules.ts', 'reach.ts', 'shareability.ts'] as const;

/** The judgement of whether a route's document may be shared: its entries. */
const JUDGEMENT = [
  'reach.ts',
  'shareability.ts',
  'shell-shape.ts',
  'module-state.ts',
  'application-modules.ts',
] as const;

/** The loader, which holds what answers the readings, and what reads past a module for them. */
const ANALYSES = ['modules.ts', 'imported-modules.ts'] as const;

/** The loader: what its value imports reach is what answers the readings. */
const LOADER = 'modules.ts';

/** The closed rules' answers of sharing. */
const CLOSED = 'closed-sharing.ts';

/** The walk of the facts past a call of an operation, which their session opens, of no code. */
const PAST = ['operation-past.ts', 'reach-facts.ts'] as const;

/**
 * The closed rules of the readings, each with every module it reaches: what no JSON holds, of what a
 * state starts of and what a site is given; and what both parts of a route middleware bind.
 */
const READING_RULES = [
  [
    'closed-json.ts',
    [
      'bounded.ts',
      '../program.ts',
      'scope.ts',
      'binding-identifiers.ts',
      'type-syntax.ts',
      'type-nodes.ts',
    ],
  ],
  [
    'closed-middleware.ts',
    [
      'bounded.ts',
      'closed-middleware-reads.ts',
      'scope.ts',
      'uses.ts',
      '../program.ts',
      'closed-kept-lists.ts',
      'collection-values.ts',
      'write-branch-arms.ts',
      'write-targets.ts',
      'binding-identifiers.ts',
      'type-syntax.ts',
      'type-nodes.ts',
    ],
  ],
] as const;

/**
 * The closed rule of the readings that answers by the rules of sharing (`RULES`), of what nothing
 * tracks and of what a module keeps: what makes a `shared` module answer otherwise, and whether an
 * import of one is written. It reaches no module but theirs, and its own lists of what is plainly
 * written and of what writes an import.
 */
const SHARED_RULE = 'closed-settled.ts';

/** The closed rules the closed answers answer by. */
const RULES = [
  'closed-untracked.ts',
  'closed-at-load.ts',
  'closed-at-load-calls.ts',
  'closed-at-load-reach.ts',
  'closed-at-load-values.ts',
  'closed-browser.ts',
  'closed-immutable.ts',
  'closed-imported.ts',
  'closed-kept.ts',
  'closed-kept-carried.ts',
  'closed-kept-declared.ts',
  'closed-kept-given.ts',
  'closed-kept-handed.ts',
  'closed-kept-lists.ts',
  'closed-kept-names.ts',
  'closed-kept-owning.ts',
  'closed-made.ts',
  'closed-makers.ts',
  'closed-part-answers.ts',
  'closed-part-calls.ts',
  'closed-part-forms.ts',
  'closed-part-methods.ts',
  'closed-part-places.ts',
  'closed-part-steps.ts',
  'closed-part-uses.ts',
  'closed-parts.ts',
  'closed-segments.ts',
  'closed-whole.ts',
  'closed-writes.ts',
  'closed-writes-globals.ts',
  'closed-writes-holders.ts',
  'closed-held.ts',
  'closed-database.ts',
  'closed-operations.ts',
  'closed-operation-calls.ts',
  'closed-exports.ts',
  'closed-rendered.ts',
] as const;

/**
 * What a file imports: the files its relative specifiers name — at run time alone, or, with
 * `types`, by an `import type` and an import of types alone too.
 */
function specifiersOf(file: string, types: boolean): readonly string[] {
  const text = readFileSync(file, 'utf8');
  const { errors, module } = parseSync(file, text, { lang: 'ts' });
  if (errors.length > 0) {
    throw new Error(`\`${file}\` did not parse: ${errors[0]?.message ?? ''}`);
  }
  const specifiers: string[] = [];
  for (const each of module.staticImports) {
    if (types || each.entries.length === 0 || each.entries.some((entry) => !entry.isType)) {
      specifiers.push(each.moduleRequest.value);
    }
  }
  for (const each of module.staticExports) {
    for (const entry of each.entries) {
      if (entry.moduleRequest !== null && (types || !entry.isType)) {
        specifiers.push(entry.moduleRequest.value);
      }
    }
  }
  for (const each of module.dynamicImports) {
    const literal = /^(['"])(.*)\1$/u.exec(
      text.slice(each.moduleRequest.start, each.moduleRequest.end),
    );
    if (literal?.[2] !== undefined) {
      specifiers.push(literal[2]);
    }
  }
  return specifiers
    .filter((specifier) => specifier.startsWith('.'))
    .map((specifier) => path.resolve(path.dirname(file), specifier));
}

/** The value imports of each file read, read once, by its path. */
const IMPORTS = new Map<string, readonly string[]>();

/** Every import of each file read, a type's too, read once, by its path. */
const TYPED = new Map<string, readonly string[]>();

/** What `file` imports at run time, read once; none of a file of no TypeScript's, as JSON. */
function importsOf(file: string): readonly string[] {
  let imports = IMPORTS.get(file);
  if (imports === undefined) {
    imports = /\.[cm]?tsx?$/u.test(file) ? specifiersOf(file, false) : [];
    IMPORTS.set(file, imports);
  }
  return imports;
}

/** What `file` imports, a type's too, read once; none of a file of no TypeScript's. */
function typedImportsOf(file: string): readonly string[] {
  let imports = TYPED.get(file);
  if (imports === undefined) {
    imports = /\.[cm]?tsx?$/u.test(file) ? specifiersOf(file, true) : [];
    TYPED.set(file, imports);
  }
  return imports;
}

/**
 * Each file `entry` reaches by `imports` — its value imports, where none is given — with the file
 * that first imported it: through none of `stops`, which are reached but not read on.
 */
function reachedFrom(
  entry: string,
  imports: (file: string) => readonly string[] = importsOf,
  stops: ReadonlySet<string> = new Set(),
): ReadonlyMap<string, string | undefined> {
  const reached = new Map<string, string | undefined>([[entry, undefined]]);
  const pending = [entry];
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
    if (next !== entry && stops.has(next)) {
      continue;
    }
    for (const target of imports(next)) {
      if (!reached.has(target)) {
        reached.set(target, next);
        pending.push(target);
      }
    }
  }
  return reached;
}

/** A file's path from the compiler's directory. */
function named(file: string): string {
  return path.relative(COMPILER, file);
}

/** The imports by which `reached`'s entry reaches `file`, from the entry. */
function pathTo(reached: ReadonlyMap<string, string | undefined>, file: string): string {
  const steps: string[] = [];
  for (let at: string | undefined = file; at !== undefined; at = reached.get(at)) {
    steps.unshift(named(at));
  }
  return steps.join(' -> ');
}

/** The imports by which `entry` reaches each of `sentinels` it reaches, from the entry. */
function pathsFrom(entry: string, sentinels: readonly string[]): readonly string[] {
  const reached = reachedFrom(path.join(COMPILER, entry));
  return sentinels
    .map((sentinel) => path.join(COMPILER, sentinel))
    .filter((sentinel) => reached.has(sentinel))
    .map((sentinel) => pathTo(reached, sentinel));
}

describe('the compiler’s value imports', () => {
  it.each(ENTRIES)('reaches no deep analysis from %s', (entry) => {
    expect(pathsFrom(entry, SENTINELS)).toStrictEqual([]);
  });

  it.each(JUDGEMENT)('judges by the readings alone from %s', (entry) => {
    expect(pathsFrom(entry, ANALYSES)).toStrictEqual([]);
  });

  it('reads and splits a route middleware by the readings alone', () => {
    expect(pathsFrom('middleware.ts', ANALYSES)).toStrictEqual([]);
  });

  it('names no analysis in the readings, by a type neither', () => {
    // The loader a session is opened of is named as a type, and not read on: what it imports is
    // what answers the readings.
    const loader = path.join(COMPILER, LOADER);
    const reached = reachedFrom(
      path.join(COMPILER, 'readings.ts'),
      typedImportsOf,
      new Set([loader]),
    );
    const analyses = ANALYSES.filter((each) => each !== LOADER)
      .map((each) => path.join(COMPILER, each))
      .filter((each) => reached.has(each))
      .map((each) => pathTo(reached, each));

    expect(analyses).toStrictEqual([]);
    expect(importsOf(path.join(COMPILER, 'readings.ts'))).toStrictEqual([]);
  });

  it('has the loader imported by the compile’s entry alone', () => {
    const loader = path.join(COMPILER, LOADER);
    const importers = readdirSync(COMPILER)
      .filter((name) => name.endsWith('.ts'))
      .filter((name) => importsOf(path.join(COMPILER, name)).includes(loader));

    expect(importers).toStrictEqual(['index.ts']);
  });

  it('reaches no module from the closed answers but their rules’ and the walk past a call', () => {
    const apart = reachedFrom(path.join(COMPILER, CLOSED));
    const ruled = new Set(
      RULES.flatMap((rule) => [...reachedFrom(path.join(COMPILER, rule)).keys()]),
    );

    expect(
      [...apart.keys()].filter((file) => !ruled.has(file)).map((file) => named(file)),
    ).toStrictEqual([CLOSED, ...PAST]);
    expect(RULES.filter((rule) => !apart.has(path.join(COMPILER, rule)))).toStrictEqual([]);
  });

  it.each(RULES)('reaches no analysis from the closed rule %s', (rule) => {
    expect(pathsFrom(rule, ANALYSES)).toStrictEqual([]);
  });

  it('reaches from the closed rule of a shared module those of the rules of sharing alone', () => {
    const ruled = new Set(
      RULES.flatMap((rule) => [...reachedFrom(path.join(COMPILER, rule)).keys()]),
    );
    const reached = [...reachedFrom(path.join(COMPILER, SHARED_RULE)).keys()];

    expect(pathsFrom(SHARED_RULE, ANALYSES)).toStrictEqual([]);
    expect(
      reached
        .filter((file) => !ruled.has(file))
        .map((file) => named(file))
        .toSorted((one, other) => one.localeCompare(other)),
    ).toStrictEqual([
      'closed-settled-imports.ts',
      'closed-settled-made.ts',
      'closed-settled-writes.ts',
      SHARED_RULE,
    ]);
  });

  it.each(READING_RULES)(
    'reaches from the closed rule %s the modules listed alone',
    (rule, listed) => {
      const reached = reachedFrom(path.join(COMPILER, rule));

      expect(pathsFrom(rule, ANALYSES)).toStrictEqual([]);
      expect([...reached.keys()].map((file) => named(file))).toStrictEqual([rule, ...listed]);
    },
  );

  it('reaches each sentinel from the compile’s entry', () => {
    const reached = reachedFrom(path.join(COMPILER, 'index.ts'));
    const unreached = [...SENTINELS, ...ANALYSES].filter(
      (sentinel) => !reached.has(path.join(COMPILER, sentinel)),
    );

    expect(unreached).toStrictEqual([]);
  });
});
