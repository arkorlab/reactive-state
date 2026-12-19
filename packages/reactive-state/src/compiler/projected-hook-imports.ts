/** Which modules consume a hook and whether its private copy resolves the same browser dependencies. */

import path from 'node:path';

import {
  isCallExpression,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isMetaProperty,
  isNamedImports,
  isStringLiteral,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import type { HookDefinition } from './hooks.ts';
import { literalSpecifier } from './load-specifiers.ts';
import { typeOnlyDependency } from './module-dependencies.ts';
import type { Modules } from './modules.ts';

interface Projection {
  readonly modules: Modules;
  readonly srcDir: string;
  readonly outDir: string;
  readonly config: string;
  readonly hook: HookDefinition;
  readonly original: string;
  readonly projected: string;
  readonly callers: readonly { readonly source: string; readonly output: string }[];
}

interface Consumer {
  readonly file: string;
  readonly name?: string;
}

interface Consumers {
  readonly byTarget: Map<string, Consumer[]>;
  readonly unresolved: Set<string>;
  opaque: boolean;
}

const CONSUMERS = new WeakMap<Modules, Consumers>();

function recordDeclaration(
  node: Statement,
  result: Consumers,
  record: (specifier: string, name?: string) => void,
): void {
  if (isImportEqualsDeclaration(node) && !node.isTypeOnly) result.opaque = true;
  if ((!isImportDeclaration(node) && !isExportDeclaration(node)) || typeOnlyDependency(node))
    return;
  const specifier = node.moduleSpecifier;
  if (specifier === undefined || !isStringLiteral(specifier)) return;
  const clause = isImportDeclaration(node) ? node.importClause : undefined;
  const named = clause?.namedBindings;
  if (
    named === undefined ||
    clause?.name !== undefined ||
    !isNamedImports(named) ||
    named.elements.length === 0
  ) {
    record(specifier.text);
    return;
  }
  for (const entry of named.elements) {
    if (!entry.isTypeOnly) record(specifier.text, (entry.propertyName ?? entry.name).text);
  }
}

/** Named imports keep their name. All other loads require the original module. */
function inspect(file: string, source: SourceFile, modules: Modules, result: Consumers): void {
  const record = (specifier: string, name?: string): void => {
    const target = modules.resolve(specifier, file);
    if (target === undefined) {
      result.unresolved.add(path.basename(specifier).replace(/\.[cm]?[jt]sx?$/u, ''));
      return;
    }
    const uses = result.byTarget.get(target) ?? [];
    uses.push(name === undefined ? { file } : { file, name });
    result.byTarget.set(target, uses);
  };
  for (const node of source.statements) recordDeclaration(node, result, record);
  function visit(node: Node): void {
    if (isMetaProperty(node) && node.keywordToken === SyntaxKind.ImportKeyword)
      result.opaque = true;
    if (
      isIdentifier(node) &&
      (node.text === 'eval' ||
        node.text === 'Function' ||
        node.text === 'createRequire' ||
        (node.text === 'require' &&
          !(isCallExpression(node.parent) && node.parent.expression === node)))
    )
      result.opaque = true;
    if (
      isCallExpression(node) &&
      (node.expression.kind === SyntaxKind.ImportKeyword ||
        (isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      const specifier = literalSpecifier(node.arguments[0]);
      if (specifier === undefined) result.opaque = true;
      else record(specifier);
    }
    node.forEachChild(visit);
  }
  source.forEachChild(visit);
}

/** The hook consumers found in one scan of the application, including modules with no reactive imports. */
function consumers({ modules, srcDir, outDir, config }: Projection): Consumers {
  const known = CONSUMERS.get(modules);
  if (known !== undefined) return known;
  const result: Consumers = { byTarget: new Map(), unresolved: new Set(), opaque: false };
  const files = new Set(
    [...modules.sources().keys()].filter((file) => !file.split(path.sep).includes('node_modules')),
  );
  result.opaque = modules.projectedSources(srcDir, outDir, (file) => {
    files.add(file);
  });
  const checked = new Set<string>();
  for (const file of files) {
    if (result.opaque) break;
    modules.inspectSource(file, (source) => {
      const directory = path.dirname(file);
      if (!checked.has(directory)) {
        checked.add(directory);
        // An imported package can have its own config. Only the application's sources are built
        // with this project's config; known external imports are still indexed in their own scope.
        const relative = path.relative(srcDir, file);
        if (
          !relative.startsWith(`..${path.sep}`) &&
          !path.isAbsolute(relative) &&
          modules.projectedConfig(file) !== config
        )
          result.opaque = true;
      }
      if (!result.opaque) inspect(file, source, modules, result);
    });
  }
  CONSUMERS.set(modules, result);
  return result;
}

/** The caller and its sibling copy select the same runtime and a single source for the omitted call. */
export function projectedHookImports(input: Projection):
  | {
      readonly helperSource: (specifier: string, file: string) => SourceFile | undefined;
    }
  | undefined {
  const { modules, hook, config, original, projected, callers } = input;
  if (callers.length === 0 || path.dirname(original) !== path.dirname(projected)) return undefined;
  const inspected = consumers(input);
  const allowed = new Set(callers.map((caller) => caller.source));
  const observed = inspected.byTarget.get(hook.module.file);
  if (
    inspected.opaque ||
    observed?.length !== allowed.size ||
    inspected.unresolved.has(path.basename(original, path.extname(original))) ||
    inspected.unresolved.has(path.basename(projected, path.extname(projected))) ||
    inspected.byTarget.has(original) ||
    inspected.byTarget.has(projected) ||
    observed.some((use) => use.name !== hook.name || !allowed.has(use.file))
  )
    return undefined;
  if (
    [original, projected, hook.module.file, ...callers.map((caller) => caller.output)].some(
      (file) => modules.projectedConfig(file) !== config,
    )
  )
    return undefined;
  return {
    helperSource(specifier, file) {
      const relative = path.relative(input.srcDir, file);
      if (
        relative.startsWith('..') ||
        path.isAbsolute(relative) ||
        !file.endsWith('.ts') ||
        modules.projectedConfig(file) !== config ||
        !modules.allowsHookHelper(config, specifier, file) ||
        modules.resolve(specifier, original) !== file ||
        modules.resolve(specifier, projected) !== file
      )
        return;
      return modules.parse(file, false).sourceFile;
    },
  };
}
