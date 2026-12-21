import path from 'node:path';

import * as React from 'react';
import {
  isExportAssignment,
  isExportDeclaration,
  isImportDeclaration,
  type SourceFile,
} from 'typescript/ast';

import { type Exported, exportsOf, starredOf } from './closed-exports.ts';
import { unshadowedReads } from './code-globals.ts';
import { importsOf } from './drizzle-values.ts';
import {
  exportTarget,
  type ExportLookup,
  type ExportRule,
  type ExportTarget,
  NO_EXPORT,
  resolveExportGraph,
} from './exported-graph.ts';
import type { Modules } from './modules.ts';
import {
  renderHookImports,
  reactHookName,
  type HookOrigin,
  type ReactHook,
} from './react-state-imports.ts';
import { isScript } from './typescript.ts';

/** The value of a local ES export, following genuine React imports through named and star exports. */
type Origin = ReactHook | 'default' | 'namespace' | 'other';
const ORDINARY: ExportRule<Origin> = {
  kind: 'const',
  lookup: { kind: 'exported', value: 'other' },
};
const ABSENT: ExportRule<Origin> = { kind: 'const', lookup: NO_EXPORT };

interface Exports {
  readonly modules: Modules;
  /** Only a competing star needs the exports of installed packages. */
  readonly packages?: Set<string> | undefined;
  readonly rules: Map<string, ExportRule<Origin>>;
  readonly resolved: Map<string, ExportLookup<Origin>>;
  readonly possible: Map<string, ReadonlySet<Origin>>;
}

function targetOf(specifier: string, name: string, from: string, reading: Exports): ExportTarget {
  const local = reading.modules.resolve(specifier, from);
  if (local !== undefined && reading.packages?.has(from) === true) reading.packages.add(local);
  return exportTarget(local ?? `\0${specifier}`, name);
}

/** The explicit value takes precedence over all star exports, including in cyclic barrels. */
function ruleOf(target: ExportTarget, reading: Exports): ExportRule<Origin> {
  const known = reading.rules.get(target.key);
  if (known !== undefined) return known;
  const rule = readRule(target, reading);
  reading.rules.set(target.key, rule);
  return rule;
}

function readRule({ file, name }: ExportTarget, reading: Exports): ExportRule<Origin> {
  if (file === '\0react') return reactExport(name);
  if (file.startsWith('\0') || !isScript(file)) return ORDINARY;
  const { sourceFile } = reading.modules.parse(file, false);
  if (reading.packages?.has(file) === true && !hasEsmExports(file, sourceFile)) return ORDINARY;
  for (const statement of sourceFile.statements) {
    const explicit = exportsOf(statement).find((each) => each.name === name);
    if (explicit !== undefined) return explicitRule(explicit, sourceFile, reading);
  }
  if (name === 'default' || name === '*') return ABSENT;
  const deps = starredOf(sourceFile).flatMap((specifier) =>
    starTargets(specifier, name, file, reading),
  );
  return deps.length === 0 ? ABSENT : { kind: 'star', deps };
}

/** The package entries a star may expose in the browser and during prerendering. */
function starTargets(
  specifier: string,
  name: string,
  from: string,
  reading: Exports,
): readonly ExportTarget[] {
  const target = targetOf(specifier, name, from, reading);
  if (reading.packages === undefined || target.file === '\0react' || !target.file.startsWith('\0'))
    return [target];
  const files = new Set(
    [
      ...reading.modules.identities(specifier, from, 'authority'),
      ...reading.modules.identities(specifier, from, 'browser'),
    ].filter((file) => path.isAbsolute(file)),
  );
  if (files.size === 0) return [target];
  const targets: ExportTarget[] = [];
  for (const file of files) {
    reading.packages.add(file);
    targets.push(exportTarget(file, name));
  }
  return targets;
}

/** A CommonJS or opaque package entry may expose names that its ECMAScript declarations do not list. */
function hasEsmExports(file: string, source: SourceFile): boolean {
  if (/\.m[jt]s$/u.test(file)) return true;
  if (/\.c[jt]s$/u.test(file)) return false;
  return source.statements.some((statement) => {
    return (
      isImportDeclaration(statement) ||
      isExportDeclaration(statement) ||
      isExportAssignment(statement) ||
      exportsOf(statement).length > 0
    );
  });
}

/** React's default object and its module namespace are distinct exports that both expose the hook. */
function reactExport(name: string): ExportRule<Origin> {
  const hook = reactHookName(name);
  if (hook !== undefined) return { kind: 'const', lookup: { kind: 'exported', value: hook } };
  switch (name) {
    case 'default': {
      return { kind: 'const', lookup: { kind: 'exported', value: 'default' } };
    }
    case '*': {
      return { kind: 'const', lookup: { kind: 'exported', value: 'namespace' } };
    }
    default: {
      return Object.hasOwn(React, name) ? ORDINARY : ABSENT;
    }
  }
}

/** A named re-export or an imported binding exported locally keeps its ECMAScript binding identity. */
function explicitRule(
  explicit: Exported,
  source: SourceFile,
  reading: Exports,
): ExportRule<Origin> {
  const imported = explicit.imported;
  if (imported !== undefined) {
    return {
      kind: 'reexport',
      dep: targetOf(imported.specifier, imported.name, source.fileName, reading),
    };
  }
  const binding = explicit.local === undefined ? undefined : importsOf(source).get(explicit.local);
  return binding === undefined
    ? ORDINARY
    : {
        kind: 'reexport',
        dep: targetOf(binding.specifier, binding.exported, source.fileName, reading),
      };
}

/** Which terminal bindings an unresolved export can reach, so an ordinary conflict stays ordinary. */
function possibleOrigins(root: ExportTarget, reading: Exports): ReadonlySet<Origin> {
  const known = reading.possible.get(root.key);
  if (known !== undefined) return known;
  const found = new Set<Origin>();
  const seen = new Set<string>();
  const pending = [root];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (seen.has(at.key)) continue;
    seen.add(at.key);
    const rule = ruleOf(at, reading);
    if (rule.kind === 'const') {
      if (rule.lookup.value !== undefined) found.add(rule.lookup.value);
    } else if (rule.kind === 'star') {
      pending.push(...rule.deps);
    } else {
      pending.push(rule.dep);
    }
  }
  reading.possible.set(root.key, found);
  return found;
}

/** A named hook export, or the hook selected from React's default or namespace object. */
function originOf(
  binding: { readonly specifier: string; readonly exported: string },
  members: readonly string[],
  file: string,
  reading: Exports,
): HookOrigin {
  const { exported, specifier } = binding;
  const [first, ...rest] = members;
  const whole = exported === '*' && first !== undefined;
  const selection = whole ? rest : members;
  if (selection.length > 1) return 'other';
  const namespace = selection.length === 1;
  const selected = reactHookName(selection[0]);
  if (namespace && selected === undefined) return 'other';
  const hookOf = (origin: Origin | undefined): ReactHook | undefined => {
    if (!namespace) return reactHookName(origin);
    return origin === 'namespace' || origin === 'default' ? selected : undefined;
  };
  const target = targetOf(specifier, whole ? first : exported, file, reading);
  const resolved = resolveExportGraph(target, (at) => ruleOf(at, reading), reading.resolved);
  if (resolved.value !== undefined || resolved.kind !== 'exported')
    return hookOf(resolved.value) ?? 'other';
  const possible = [...possibleOrigins(target, reading)].map((origin) => hookOf(origin));
  if (possible.includes('useState')) return 'ambiguous-state';
  return possible.some((hook) => hook !== undefined) ? 'ambiguous-hook' : 'other';
}

/** The hook bindings imported through application modules, memoized for one compile. */
export function rememberStateImports(modules: Modules): void {
  const reading: Exports = { modules, possible: new Map(), resolved: new Map(), rules: new Map() };
  const verified: Exports = {
    modules,
    packages: new Set(),
    possible: new Map(),
    resolved: new Map(),
    rules: new Map(),
  };
  const freeReads = new WeakMap<SourceFile, ReturnType<typeof unshadowedReads>>();
  renderHookImports.set(modules, (identifier, member) => {
    const source = identifier.getSourceFile();
    const binding = importsOf(source).get(identifier.text);
    if (binding === undefined) return 'other';
    let origin = originOf(binding, member, source.fileName, reading);
    if (origin === 'ambiguous-state' || origin === 'ambiguous-hook')
      origin = originOf(binding, member, source.fileName, verified);
    if (origin === 'other') return origin;
    let free = freeReads.get(source);
    if (free === undefined) {
      free = unshadowedReads(source);
      freeReads.set(source, free);
    }
    return free.has(identifier) ? origin : 'other';
  });
}
