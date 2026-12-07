import {
  type BindingElement,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isBindingElement,
  isConditionalExpression,
  isImportDeclaration,
  isStringLiteral,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isEnumDeclaration,
  isExportAssignment,
  isExportDeclaration,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isModuleDeclaration,
  isNamedExports,
  isObjectBindingPattern,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { GLOBAL_OBJECTS, KEY_READERS, patternKey } from './code-globals.ts';
import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { constantKey, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedCapturedValues } from './framed-captured-selections.ts';
import { definitelyBefore, framedHeldValues } from './framed-held-members.ts';
import { framedVariableWritesOf } from './framed-member-writes.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { isBlockScoped, readsBinding } from './scope.ts';
import { useOf } from './uses.ts';
import { assignedTo, declaringOf, type Imported, readsGlobal } from './write-declarations.ts';

/**
 * Global, holder-alias and Node builtin-loader resolution for `native-prototype-slots.ts`: what a
 * module's read of a global, a constant holding one, or a Node loader import (`process`, `module`,
 * `vm`, `repl`, `inspector`) stands for when certifying that prototypes hold no numeric slots.
 */

/**
 * What a read stands for, as `handedOn` judges its use: `inherited` is the prototype of a global no
 * array inherits from, whose named fields an element of another kind may still inherit; `maker` is
 * what made a value, `value.constructor`, which may be `Function` and make code of text.
 */
export type Reference =
  | 'code'
  | 'constructor'
  | 'global'
  | 'inherited'
  | 'loader'
  | 'maker'
  | 'prototype'
  | 'reader'
  | 'symbol';

/** The prototypes an array's missing slot is read off, by the names a global's read goes by. */
const PROTOTYPES: ReadonlySet<string> = new Set(['Array.prototype', 'Object.prototype']);

/** The constructors whose `prototype` those are. */
const CONSTRUCTORS: ReadonlySet<string> = new Set(['Array', 'Object']);

/** The globals and builtin namespaces whose members reach code or native module loaders. */
const HOLDERS: ReadonlySet<string> = new Set([...GLOBAL_OBJECTS, 'module', 'process']);

/** What makes code of the text it is given. */
const CODE: ReadonlySet<string> = new Set(['eval', 'Function']);

/** Node globals, process bindings and module loaders that load or evaluate runtime modules. */
const CREATE_REQUIRE = 'module.createRequire';
const LOADERS: ReadonlySet<string> = new Set([
  CREATE_REQUIRE,
  'module._load',
  'module.prototype',
  'module.require',
  'process._linkedBinding',
  'process.binding',
  'process.dlopen',
  'process.getBuiltinModule',
  'process.mainModule',
  'require',
  'vm',
]);

/** Node builtin modules whose exports evaluate code or expose runtime inspector evaluation. */
const CODE_IMPORTS: ReadonlySet<string> = new Set([
  'inspector',
  'inspector/promises',
  'repl',
  'vm',
]);

/** Scheme prefixes for Node builtin specifiers and inline JavaScript data modules. */
const NODE_PREFIX = 'node:';
const DATA_PREFIX = 'data:';

/** The natives that answer what a value inherits. */
export const INHERITED: ReadonlySet<string> = new Set([
  'Object.getPrototypeOf',
  'Reflect.getPrototypeOf',
]);

/** Local names exported by `export { local as exported }` clauses in each module, read once. */
const EXPORTED = new WeakMap<SourceFile, ReadonlySet<string>>();

/** Whether `node` carries TypeScript's `declare` modifier and emits nothing at runtime. */
export function isAmbientDeclaration(node: Node): boolean {
  if (
    !isVariableStatement(node) &&
    !isFunctionDeclaration(node) &&
    !isClassDeclaration(node) &&
    !isEnumDeclaration(node) &&
    !isModuleDeclaration(node)
  )
    return false;
  return node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.DeclareKeyword) === true;
}

/** A dynamic import or a createRequire handle loads a code or loader module, inline data, or an unread specifier. */
export function loadsRuntimeModule(node: Node): boolean {
  if (!isCallExpression(node)) return false;
  if (node.expression.kind !== SyntaxKind.ImportKeyword && !createdRequire(node.expression))
    return false;
  const [specifier] = node.arguments;
  const key = specifier === undefined ? undefined : constantKey(specifier);
  if (key === undefined || key.startsWith(DATA_PREFIX)) return true;
  const bare = bareModuleName(key);
  return CODE_IMPORTS.has(bare) || bare === 'module' || bare === 'process';
}

const REQUIRE_HANDLES = new WeakMap<Expression, boolean>();
const MODULE_IMPORTS = new WeakMap<SourceFile, boolean>();
const REQUIRE_PATHS = { module: 'module', factory: CREATE_REQUIRE } as const;
type LoaderRole = 'factory' | 'handle' | 'module';
interface LoaderRead {
  readonly value: Expression;
  readonly role: LoaderRole;
}

/** A loader created by Node's createRequire, including a factory alias or a reaching handle assignment. */
function createdRequire(callee: Expression): boolean {
  const known = REQUIRE_HANDLES.get(callee);
  if (known !== undefined) return known;
  const made = constantOrigin(callee);
  const factory = made !== undefined && isCallExpression(made) ? made.expression : undefined;
  const direct =
    factory !== undefined &&
    globalPath(constantOrigin(factory) ?? factory)?.join('.') === CREATE_REQUIRE;
  const result = direct || (importsModule(callee.getSourceFile()) && reachesFactory(callee));
  REQUIRE_HANDLES.set(callee, result);
  return result;
}

/** Other modules need only the direct global-loader proof. */
function importsModule(file: SourceFile): boolean {
  const cached = MODULE_IMPORTS.get(file);
  if (cached !== undefined) return cached;
  const found = file.statements.some((each) => {
    return (
      isImportDeclaration(each) &&
      isStringLiteral(each.moduleSpecifier) &&
      bareModuleName(each.moduleSpecifier.text) === 'module'
    );
  });
  MODULE_IMPORTS.set(file, found);
  return found;
}

function reachesFactory(callee: Expression): boolean {
  const pending: LoaderRead[] = [{ value: callee, role: 'handle' }];
  const seen = {
    handle: new Set<Expression>(),
    factory: new Set<Expression>(),
    module: new Set<Expression>(),
  };
  for (let read = pending.pop(); read !== undefined; read = pending.pop()) {
    const { role } = read;
    const value = unwrapped(read.value);
    if (seen[role].has(value)) continue;
    seen[role].add(value);
    if (role !== 'handle' && globalPath(value)?.join('.') === REQUIRE_PATHS[role]) return true;
    addLoaderSources(value, role, pending);
  }
  return false;
}

/** Expressions that can supply a handle, its factory, or the module owning that factory. */
function addLoaderSources(value: Expression, role: LoaderRole, pending: LoaderRead[]): void {
  if (role === 'handle' && isCallExpression(value))
    pending.push({ value: value.expression, role: 'factory' });
  else if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const chain = memberChain(value);
    if (chain !== undefined && isExpression(chain.root))
      addLoaderSelection({ value: chain.root, keys: chain.names }, value, role, pending);
  } else if (isIdentifier(value)) addLoaderBindings(value, role, pending);
  else if (isBinaryExpression(value) || isConditionalExpression(value)) {
    const values = framedSourceValues(value) ?? [];
    for (const branch of values) pending.push({ role, value: branch });
  }
}

/**
 * What a name may hold at its read: the values assigned to it, and its declaration's initializer
 * unless an assignment certainly replaced it first, which `framedHeldValues` does not tell for a
 * destructured binding.
 */
function addLoaderBindings(value: Identifier, role: LoaderRole, pending: LoaderRead[]): void {
  const held = framedHeldValues(value, [], value);
  if (held === undefined) return;
  const possible =
    held.initial === undefined || replacedBeforeRead(value)
      ? held.held
      : [...held.held, held.initial];
  for (const candidate of possible) addLoaderSelection(candidate, candidate.value, role, pending);
}

/**
 * Whether a plain assignment statement of the name, in a block around the read and after the
 * declaration (a `var` may be assigned above it), runs before the read. The module's assignments
 * of the declaration are indexed once, so a name nothing assigns costs a lookup at each read, and
 * one that is assigned costs its own assignments, not the statements around the read. A pattern's
 * names share its declaration, so an assignment counts only where it targets the name read.
 */
function replacedBeforeRead(read: Identifier): boolean {
  const declared = frameDeclarationOf(read);
  if (declared === undefined || !isVariableDeclaration(declared)) return false;
  return framedVariableWritesOf(read.getSourceFile(), declared).some(({ node }) => {
    const target = unwrapped(node.left);
    return (
      isIdentifier(target) &&
      target.text === read.text &&
      node.pos >= declared.end &&
      definitelyBefore(useOf(node).at, read)
    );
  });
}

/** A holder member supplies its selected value. A native namespace supplies its named factory. */
function addLoaderSelection(
  source: AssignedFrameSource,
  point: Node,
  role: LoaderRole,
  pending: LoaderRead[],
): void {
  for (const selected of framedCapturedValues(source, point)) {
    if (selected.keys.length === 0) pending.push({ role, value: selected.value });
    else if (
      role === 'factory' &&
      selected.keys.length === 1 &&
      selected.keys[0] === 'createRequire'
    )
      pending.push({ role: 'module', value: selected.value });
  }
}

/** Strips Node's `node:` scheme from a builtin module specifier. */
function bareModuleName(specifier: string): string {
  return specifier.startsWith(NODE_PREFIX) ? specifier.slice(NODE_PREFIX.length) : specifier;
}

/** Member keys along a readable property or constant-bracket chain, with its unwrapped base. */
function memberChain(
  node: Node,
): { readonly root: Node; readonly names: readonly string[] } | undefined {
  const names: string[] = [];
  let each = isExpression(node) ? unwrapped(node) : node;
  while (isPropertyAccessExpression(each) || isElementAccessExpression(each)) {
    const key = frameMemberName(each);
    if (key === undefined) return undefined;
    names.unshift(key);
    each = unwrapped(each.expression);
  }
  return { root: each, names };
}

/** Joins `root` and `names`, folding leading global-object steps (`root.window.eval` -> `eval`). */
function normalizedPath(root: readonly string[], names: readonly string[]): readonly string[] {
  const path = [...root, ...names];
  while (path.length > 1 && GLOBAL_OBJECTS.has(path[0] ?? '')) path.shift();
  return path;
}

/**
 * The names a read of a global, a native loader import, or a constant holding a global or native
 * holder goes by, each key read as the compile reads one (`frameMemberName`).
 */
export function globalPath(node: Node): readonly string[] | undefined {
  const chain = memberChain(node);
  if (chain === undefined || !isIdentifier(chain.root)) return undefined;
  const root = directRoot(chain.root) ?? heldHolderPath(chain.root);
  return root === undefined ? undefined : normalizedPath(root, chain.names);
}

/** The direct global or native-import holder name of `node`, without following local aliases. */
export function directHolderName(node: Node): string | undefined {
  const chain = memberChain(node);
  if (chain === undefined || !isIdentifier(chain.root)) return undefined;
  const root = directRoot(chain.root);
  if (root === undefined) return undefined;
  return holderName(normalizedPath(root, chain.names));
}

/** The canonical name of a global object or native holder selected by `path`. */
function holderName(path: readonly string[]): string | undefined {
  const name = path.join('.');
  if (GLOBAL_OBJECTS.has(name)) return 'globalThis';
  return HOLDERS.has(name) ? name : undefined;
}

/** The direct global or native loader import `name` reads where it stands. */
function directRoot(name: Identifier): readonly string[] | undefined {
  if (!readsBinding(name) || isDeclaredIdentifier(name)) return undefined;
  if (readsGlobal(name)) return [name.text];
  const imported = declaringOf(name)?.imported;
  return imported === undefined ? undefined : importedRoot(imported);
}

/** Whether `name` is the declared binding name of its parent declaration rather than a read. */
function isDeclaredIdentifier(name: Identifier): boolean {
  const { parent } = name;
  if (
    isVariableDeclaration(parent) ||
    isParameterDeclaration(parent) ||
    isBindingElement(parent) ||
    isFunctionDeclaration(parent) ||
    isFunctionExpression(parent) ||
    isClassDeclaration(parent) ||
    isClassExpression(parent) ||
    isEnumDeclaration(parent) ||
    isModuleDeclaration(parent)
  )
    return parent.name === name;
  return false;
}

/** A runtime reference to an import from a code-evaluating Node builtin. */
export function readsCodeImport(node: Node): boolean {
  if (!isIdentifier(node) || !readsBinding(node) || isDeclaredIdentifier(node)) return false;
  const imported = declaringOf(node)?.imported;
  return imported !== undefined && importedRoot(imported)?.[0] === 'vm';
}

/** Maps an import of Node's process, module or code-evaluating builtins to its path. */
function importedRoot(imported: Imported): readonly string[] | undefined {
  const bare = bareModuleName(imported.specifier);
  if (CODE_IMPORTS.has(bare)) return ['vm'];
  if (bare === 'process')
    return imported.name === 'default' || imported.name === '*'
      ? ['process']
      : ['process', imported.name];
  if (bare !== 'module') return undefined;
  return imported.name === 'default' || imported.name === '*' || imported.name === 'Module'
    ? ['module']
    : ['module', imported.name];
}

/** What a global's or native import's read stands for: a prototype, a constructor, a loader. */
export function globalReference(path: readonly string[]): Reference | undefined {
  const text = path.join('.');
  if (text === 'Symbol') return 'symbol';
  if (PROTOTYPES.has(text)) return 'prototype';
  if (CONSTRUCTORS.has(text)) return 'constructor';
  if (path.at(-1) === 'constructor') return 'maker';
  if (HOLDERS.has(text)) return 'global';
  if (CODE.has(text)) return 'code';
  if (LOADERS.has(text)) return 'loader';
  if (INHERITED.has(text) || KEY_READERS.has(text)) return 'reader';
  if (path.at(-1) !== 'prototype') return undefined;
  // `Map.prototype` is no array's; `Array.prototype.constructor.prototype` is.
  return path.length > 2 ? 'prototype' : 'inherited';
}

/** The initializer's member path and the optional key selected by an object binding. */
interface HolderStep {
  readonly read: Identifier;
  readonly root: Identifier;
  readonly members: readonly string[];
  readonly key: string | undefined;
}

/** Stable alias reads across this syntax tree. A null entry also ends a cycle in progress. */
const HELD_PATHS = new WeakMap<Identifier, readonly string[] | null>();

/** A stable whole binding or named object-pattern member selected from a known holder. */
function heldHolderPath(name: Identifier): readonly string[] | undefined {
  const steps: HolderStep[] = [];
  let read = name;
  for (;;) {
    const cached = HELD_PATHS.get(read);
    if (cached !== undefined)
      return cached === null ? undefined : selectedHolderPath(cached, steps, true);
    HELD_PATHS.set(read, null);
    const step = heldStep(read);
    if (step === undefined) return undefined;
    steps.push(step);
    const direct = directRoot(step.root);
    if (direct !== undefined) return selectedHolderPath(direct, steps, false);
    read = step.root;
  }
}

/** Applies stable aliases from their global root, checking each new member selection. */
function selectedHolderPath(
  root: readonly string[],
  steps: readonly HolderStep[],
  fromBinding: boolean,
): readonly string[] | undefined {
  let path = root;
  let fromAlias = fromBinding;
  for (const { read, members, key } of steps.toReversed()) {
    if (!fromAlias || key !== undefined || members.length > 0) {
      const holder = holderName(normalizedPath(path, members));
      if (holder === undefined) return undefined;
      path = key === undefined ? [holder] : normalizedPath([holder], [key]);
    }
    HELD_PATHS.set(read, path);
    fromAlias = true;
  }
  return path;
}

/** The member selection supplied by the stable block-scoped declaration read at `read`. */
function heldStep(read: Identifier): HolderStep | undefined {
  if (!readsBinding(read)) return undefined;
  const variable = declaringOf(read)?.variable;
  if (
    variable === undefined ||
    !isVariableDeclaration(variable) ||
    variable.name === read ||
    variable.initializer === undefined ||
    !isVariableDeclarationList(variable.parent) ||
    !isBlockScoped(variable.parent)
  )
    return undefined;
  const key = isIdentifier(variable.name) ? undefined : boundElementKey(variable, read);
  if (isIdentifier(variable.name) ? assignedTo(variable).length > 0 : key === undefined)
    return undefined;
  const chain = memberChain(variable.initializer);
  return chain === undefined || !isIdentifier(chain.root)
    ? undefined
    : { read, root: chain.root, members: chain.names, key };
}

/**
 * Whether `at` is what a block-scoped constant holds whole, never assigned nor exported: the
 * holder is judged where the constant is read (`heldHolderPath`), which an export moves out.
 */
export function heldWhole(parent: Node, at: Node): boolean {
  if (
    !isVariableDeclaration(parent) ||
    !isIdentifier(parent.name) ||
    parent.name === at ||
    !isVariableDeclarationList(parent.parent) ||
    !isBlockScoped(parent.parent) ||
    assignedTo(parent).length > 0 ||
    hasSeparateRuntimeExport(parent)
  )
    return false;
  const statement = parent.parent.parent;
  return (
    !isVariableStatement(statement) ||
    statement.modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) !== true
  );
}

/** A separate value export names a variable statement of the module's own scope. */
export function hasSeparateRuntimeExport(variable: VariableDeclaration): boolean {
  const { name } = variable;
  const statement = variable.parent.parent;
  return (
    isIdentifier(name) &&
    isVariableStatement(statement) &&
    isSourceFile(statement.parent) &&
    exportedNames(statement.parent).has(name.text)
  );
}

/** Fixed object-pattern key for an unassigned identifier binding `read` inside `variable`. */
export function boundElementKey(
  variable: VariableDeclaration,
  read: Identifier,
): string | undefined {
  if (!isObjectBindingPattern(variable.name)) return undefined;
  for (const element of variable.name.elements) {
    if (element.name === undefined || !isIdentifier(element.name)) continue;
    if (element.name.text !== read.text) continue;
    if (!unassignedPatternElement(variable, element) || element.name === read) return undefined;
    return patternKey(element);
  }
  return undefined;
}

/** Whether `element` binds an identifier without rest, default, or reassignment in `variable`. */
export function unassignedPatternElement(
  variable: VariableDeclaration,
  element: BindingElement,
): boolean {
  return (
    element.dotDotDotToken === undefined &&
    element.initializer === undefined &&
    element.name !== undefined &&
    isIdentifier(element.name) &&
    assignedTo(variable, element.name).length === 0
  );
}

/** Local names one runtime export declaration hands out of its module. */
function localExportNames(statement: Statement): readonly string[] {
  if (isExportAssignment(statement)) {
    const value = unwrapped(statement.expression);
    return isIdentifier(value) ? [value.text] : [];
  }
  if (
    !isExportDeclaration(statement) ||
    statement.isTypeOnly ||
    statement.moduleSpecifier !== undefined ||
    statement.exportClause === undefined ||
    !isNamedExports(statement.exportClause)
  )
    return [];
  return statement.exportClause.elements.flatMap((element) =>
    element.isTypeOnly ? [] : [(element.propertyName ?? element.name).text],
  );
}

/** Local names runtime exports hand out of `source`. */
export function exportedNames(source: SourceFile): ReadonlySet<string> {
  let names = EXPORTED.get(source);
  if (names === undefined) {
    names = new Set(source.statements.flatMap((statement) => localExportNames(statement)));
    EXPORTED.set(source, names);
  }
  return names;
}
