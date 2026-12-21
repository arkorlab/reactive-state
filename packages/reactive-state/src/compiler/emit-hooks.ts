import path from 'node:path';

import {
  type Expression,
  type Identifier,
  type ImportDeclaration,
  isBlock,
  isCallExpression,
  isExpression,
  isExportDeclaration,
  isImportDeclaration,
  isInterfaceDeclaration,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeReferenceNode,
  type Node,
  type ParameterDeclaration,
  type SourceFile,
  type Statement,
  type TypeNode,
} from 'typescript/ast';

import {
  copiedHookExport,
  copiedHookNamespace,
  forbiddenHookSource,
  runtimeImport,
} from './compiled-hook-imports.ts';
import { relativeSpecifier } from './emit-app.ts';
import { header } from './emit-authority.ts';
import { compiledCall, runtimeModuleOf } from './emit-client.ts';
import type { HookModule } from './hooks.ts';
import { importDeclarations, type ImportedModule, type ImportLine } from './imports.ts';
import { isImport, literalSpecifierNode } from './load-specifiers.ts';
import { directiveText } from './memo-directives.ts';
import { typeOnlyDependency } from './module-dependencies.ts';
import type { ModuleClass } from './modules.ts';
import type { ProjectedHookBody } from './projected-hook-body.ts';
import { type Space, walk } from './scope.ts';
import { type Rewrite, spliced, splicedFrom, textOf } from './splice.ts';
import type { ApplySite } from './updaters.ts';

/**
 * The copy of a module of custom hooks the browser runs (`<module id>.ts`): the module as it is
 * written, save that `useReactiveState` is the framework's, that a parameter a state is declared
 * with as it is takes what the authority made of its caller's argument (`StateInput<number>` of
 * `FieldRef<number>`, `LocalStateInput<T>` of a local state's `T`), and that each registered update
 * names its updater.
 */

interface HookCopyInput {
  readonly projection?: ProjectedHookBody | undefined;
  readonly module: HookModule;
  /** Where the copy imports a module the compile writes a copy or a stub of; none for another. */
  readonly outputOf: (target: ModuleClass) => string | undefined;
  /** Where the original relative module lives, as a specifier from the generated file. */
  readonly sourceRelative: (specifier: string) => string;
  /** The framework's browser half the copy imports, where not `REACT` (`ClientInput`). */
  readonly runtimeModule?: string | undefined;
}

/** A parameter a state is declared with, as the copy types it: the input it takes, of `type`. */
interface Typed {
  readonly type: TypeNode;
  /** `StateInput`, of what may bind a field, or `LocalStateInput`, of a local state's value. */
  readonly wrapper: 'LocalStateInput' | 'StateInput';
}

/**
 * Each parameter a state of the module's hooks is declared with as it is, by its type's node: the
 * value's type, and the input the copy takes — of a local state's value, or of what may bind a field.
 */
function typedOf(module: HookModule): ReadonlyMap<Node, Typed> {
  const typed = new Map<Node, Typed>();
  for (const definition of module.definitions.values()) {
    const { parameters } = definition.declaration;
    const local = new Set(
      [...definition.fed.values()]
        .filter((fed) => !fed.persistent)
        .map((fed) => parameters[fed.index]),
    );
    for (const [parameter, type] of definition.sides.inputs) {
      if (parameter.type !== undefined) {
        typed.set(parameter.type, {
          type,
          wrapper: local.has(parameter) ? 'LocalStateInput' : 'StateInput',
        });
      }
    }
  }
  return typed;
}

/** The directives a copy keeps at its top, as its module's prologue holds them: none other. */
const KEPT_DIRECTIVES: ReadonlySet<string> = new Set(['use client', 'use memo', 'use no memo']);

/**
 * The directives of the prologue of `sourceFile` that a copy writes at its top, in their order:
 * `'use client'`, and the React Compiler's (`memo-directives.ts`), which act only there — each as it
 * is written, as the analysis reads them. Any other string stays where it was, among the code.
 */
function keptDirectives(sourceFile: SourceFile): readonly Statement[] {
  const kept: Statement[] = [];
  for (const statement of sourceFile.statements) {
    const text = directiveText(statement, sourceFile);
    if (text === undefined) break;
    if (KEPT_DIRECTIVES.has(text)) kept.push(statement);
  }
  return kept;
}

/** What a copy of a hook module is written with beside its module: its projection, its runtime. */
interface HookCopyOptions {
  /** The body a projected copy returns in place of the hook's (`emitProjectedHooks`). */
  readonly projection?: ProjectedHookBody | undefined;
  /** The framework's browser half the copy imports, where not `REACT` (`ClientInput`). */
  readonly runtimeModule?: string | undefined;
}

export function emitHookFile(
  module: HookModule,
  file: string,
  outputOf: HookCopyInput['outputOf'],
  options: HookCopyOptions = {},
): string {
  return emitHookModule({
    module,
    outputOf,
    projection: options.projection,
    runtimeModule: options.runtimeModule,
    sourceRelative: (specifier) =>
      relativeSpecifier(file, path.resolve(path.dirname(module.file), specifier)),
  });
}

function emitHookModule(input: HookCopyInput): string {
  const { module } = input;
  const { sourceFile } = module;
  const inputs = new Map<ParameterDeclaration, TypeNode>();
  const calls = new Map<Node, ApplySite>();
  for (const definition of module.definitions.values()) {
    for (const [parameter, type] of definition.sides.inputs) {
      inputs.set(parameter, type);
    }
    for (const [call, site] of definition.writes.calls) {
      calls.set(call, site);
    }
  }
  const typed = typedOf(module);
  const { projection } = input;
  const rewrite: Rewrite = (node) => {
    if (node === projection?.returned.parent && isBlock(node)) {
      const kept = node.statements
        .filter((statement) => !projection.omitted.has(statement))
        .map((statement) => {
          if (statement === projection.returned) {
            return (
              sourceFile.text.slice(statement.pos, statement.getStart(sourceFile)) +
              projection.result
            );
          }
          return splicedFrom(statement, statement.pos, sourceFile, rewrite);
        });
      return `{${kept.join('')}${sourceFile.text.slice(projection.returned.end, node.end)}`;
    }
    if (isExpression(node) && isImport(node.parent) && node.parent.arguments[0] === node)
      return dynamicHookArgument(node, input);
    if (isStringLiteral(node)) return copiedHookExport(node, input.outputOf);
    const parameter = typed.get(node);
    if (parameter !== undefined) {
      return `${parameter.wrapper}<${spliced(parameter.type, sourceFile, rewrite)}>`;
    }
    const site = calls.get(node);
    return site !== undefined && isCallExpression(node)
      ? compiledCall(node, site, { rewrite, sourceFile })
      : undefined;
  };
  const skipped = new Set<Node>();
  for (const [parameter, type] of inputs) {
    if (
      parameter.type !== undefined &&
      parameter.type !== type &&
      isTypeReferenceNode(parameter.type)
    ) {
      skipped.add(parameter.type.typeName);
    }
  }
  const wrappers = new Set<string>();
  for (const { wrapper } of typed.values()) {
    wrappers.add(wrapper);
  }
  refuseWrapperNames(module, wrappers);
  const framework = frameworkImport(module, wrappers, runtimeModuleOf(input));
  return moduleText(module, framework, importsOf(input, skipped), rewrite);
}

function dynamicHookArgument(argument: Expression, input: HookCopyInput): string | undefined {
  const literal = literalSpecifierNode(argument);
  if (literal === undefined)
    return input.module.fail(
      'A dynamic import in a copied hook module must use a literal module specifier so its browser target can be verified.',
      argument,
    );
  const from = copiedHookNamespace(literal, input.outputOf, input.sourceRelative);
  if (from === undefined) return undefined;
  return textOf(argument, argument.getSourceFile(), (node) =>
    node === literal ? from : undefined,
  );
}

function frameworkImport(
  module: HookModule,
  wrappers: ReadonlySet<string>,
  runtime: string,
): readonly string[] {
  const types = ['LocalStateInput', 'StateInput'].filter((name) => wrappers.has(name));
  if (module.intrinsic === undefined)
    return types.length === 0 ? [] : [`import type { ${types.join(', ')} } from '${runtime}';`];
  const names = [...types.map((name) => `type ${name}`), 'useReactiveState'];
  return [`import { ${names.join(', ')} } from '${runtime}';`];
}

/** ESM evaluates imported and re-exported modules in their original source order. */
function moduleText(
  module: HookModule,
  framework: readonly string[],
  imports: ReadonlyMap<ImportDeclaration, readonly string[]>,
  rewrite: Rewrite,
): string {
  const { sourceFile } = module;
  const directives = keptDirectives(sourceFile);
  const dependencies = module.intrinsic === undefined ? [...framework] : [];
  const body: string[] = [];
  for (const statement of sourceFile.statements) {
    if (isImportDeclaration(statement)) {
      dependencies.push(...(imports.get(statement) ?? framework));
    } else if (!directives.includes(statement)) {
      const text = splicedFrom(statement, statement.pos, sourceFile, rewrite);
      if (isExportDeclaration(statement) && statement.moduleSpecifier !== undefined)
        dependencies.push(text.trimStart());
      else body.push(text);
    }
  }
  return [
    header(module.fileName, 'module'),
    ...directives.map((directive) => directive.getText(sourceFile)),
    ...dependencies,
    '',
    body.join('').replace(/^\n+/u, ''),
    '',
  ].join('\n');
}

/**
 * Refuses a name the copy writes a wrapper by — `StateInput`, `LocalStateInput` — that the module
 * declares too, as a hook's type parameter or a type of its own: the wrapper, written inside the
 * hook or beside the type, would name that, and the copy would not type-check.
 */
function refuseWrapperNames(module: HookModule, wrappers: ReadonlySet<string>): void {
  const names: Identifier[] = [...module.definitions.values()].flatMap(
    (definition) => definition.declaration.typeParameters?.map((parameter) => parameter.name) ?? [],
  );
  for (const statement of module.statements) {
    if (isTypeAliasDeclaration(statement) || isInterfaceDeclaration(statement)) {
      names.push(statement.name);
    }
  }
  const taken = names.find((name) => wrappers.has(name.text));
  if (taken !== undefined) {
    module.fail(
      `\`${taken.text}\` is a name the copy of this module writes a parameter's type by, which a state of a hook is declared with as it is: declare the type under another name.`,
      taken,
    );
  }
}

/** What the copy imports of the module's imports: what its code reads, and the types it names. */
function importsOf(
  input: HookCopyInput,
  skipped: ReadonlySet<Node>,
): ReadonlyMap<ImportDeclaration, readonly string[]> {
  const { module } = input;
  const bindings = new Map(
    module.modules.flatMap((imported) =>
      imported.bindings.map((binding) => [binding.name.text, binding] as const),
    ),
  );
  const values = new Set<string>();
  const types = new Set<string>();
  const declared = new Set(bindings.keys());
  const read = (identifier: Identifier, space: Space): void => {
    if (skipped.has(identifier)) {
      return;
    }
    const binding = bindings.get(identifier.text);
    if (binding === undefined) {
      return;
    }
    if (space === 'type' || binding.typeOnly) {
      types.add(identifier.text);
      return;
    }
    checkBrowserImport(input, binding.module, identifier);
    values.add(identifier.text);
  };
  const roots = input.projection?.importRoots ?? module.statements;
  for (const root of roots) {
    walk(root, { declared, declaring: new Set(), topLevel: declared }, { read }, module.fail);
  }
  return new Map(
    module.modules.map((imported) => {
      const lines =
        input.projection?.omittedImports.has(imported.declaration) === true
          ? []
          : hookImport(input, imported, values, types);
      return [imported.declaration, lines];
    }),
  );
}

function hookImport(
  input: HookCopyInput,
  imported: ImportedModule,
  values: ReadonlySet<string>,
  types: ReadonlySet<string>,
): readonly string[] {
  const { kind } = imported.target;
  const lines: ImportLine[] = [];
  for (const binding of imported.bindings) {
    const name = binding.name.text;
    if (values.has(name)) {
      lines.push(runtimeImport(binding, input.outputOf));
    } else if (types.has(name)) {
      const from = kind === 'hooks' ? input.outputOf(imported.target) : undefined;
      lines.push({ binding, from: from ?? imported.written, typeOnly: true });
    }
  }
  const imports = importDeclarations(lines);
  if (typeOnlyDependency(imported.declaration) || lines.some((line) => !line.typeOnly))
    return imports;
  const [binding] = imported.bindings;
  if (binding === undefined)
    return input.module.fail(
      'A hook module imports at least one name from each module.',
      imported.declaration,
    );
  checkBrowserImport(input, imported, binding.name);
  const { from } = runtimeImport(binding, input.outputOf);
  return [`import ${from};`, ...imports];
}

function checkBrowserImport(input: HookCopyInput, imported: ImportedModule, at: Identifier): void {
  const restricted = forbiddenHookSource(imported.target.kind);
  if (restricted !== undefined)
    input.module.fail(
      `\`${at.text}\` is \`${imported.specifier}\`'s, ${restricted}, which the copy of the module — the browser's — cannot import. Use \`import type\` for an erased dependency.`,
      at,
    );
}
