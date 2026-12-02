import {
  type ArrowFunction,
  type CallExpression,
  type ExportDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrowFunction,
  isBigIntLiteral,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isExportDeclaration,
  isExpression,
  isExternalModule,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLikeDeclaration,
  isIdentifier,
  isImportDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamedExports,
  isNumericLiteral,
  isParameterDeclaration,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isSourceFile,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type ParameterDeclaration,
  type SourceFile,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { isBlockScoped, isTypeOnly, readsBinding } from './scope.ts';
import { assignedTo, declaredAt, declaringOf } from './write-declarations.ts';

/**
 * Whether an element-access key answers a number or a bigint wherever it runs, proven from runtime
 * values rather than erased TypeScript type annotations: a numeric or bigint literal, a numeric
 * unary or binary operator's result, a block-scoped variable initialized where it is declared and
 * never reassigned whose value answers a number, or an unassigned non-rest parameter of a closed
 * local function whose every call hands it a number or omits it for a default that answers one.
 */

/** The binary operators whose result is a number or a bigint, which names an index alone. */
const NUMERIC: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandToken,
  SyntaxKind.AsteriskAsteriskToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.BarToken,
  SyntaxKind.CaretToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanGreaterThanToken,
  SyntaxKind.LessThanLessThanToken,
  SyntaxKind.MinusToken,
  SyntaxKind.PercentToken,
  SyntaxKind.SlashToken,
]);

/** The modifiers that hand a declaration out of its module. */
const EXPORT_MODIFIERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.DefaultKeyword,
  SyntaxKind.ExportKeyword,
]);

/** How many names a key is followed through to what they hold. */
const NAMES_FOLLOWED = 8;

/**
 * The names whose read lets code change a binding it does not name: `eval` runs text in scope, and
 * `arguments` aliases a simple parameter of a sloppy function (`arguments[0] = '__proto__'`).
 */
const DYNAMIC_NAMES: ReadonlySet<string> = new Set(['arguments', 'eval']);

/** Each module's runtime binding references by target declaration, and whether scope is dynamic. */
interface ModuleUses {
  readonly dynamicScope: boolean;
  readonly byTarget: ReadonlyMap<Node, readonly Identifier[]>;
}

/** Each module's binding uses, read once. */
const USES = new WeakMap<SourceFile, ModuleUses>();

/**
 * Whether `key` answers a number: a numeric or bigint literal, a count, a numeric operator's
 * result, or a name that holds one wherever it is read (`numericBinding`).
 */
export function numericKey(key: Expression): boolean {
  return answersNumber(key, 0);
}

/** Whether `key` answers a number (`numericKey`), past `depth` names followed. */
function answersNumber(key: Expression, depth: number): boolean {
  const value = unwrapped(key);
  if (isNumericLiteral(value) || isBigIntLiteral(value)) return true;
  if (isPrefixUnaryExpression(value) || isPostfixUnaryExpression(value))
    return value.operator !== SyntaxKind.ExclamationToken;
  if (isBinaryExpression(value)) return NUMERIC.has(value.operatorToken.kind);
  return isIdentifier(value) && depth < NAMES_FOLLOWED && numericBinding(value, depth + 1);
}

/**
 * Whether `name` holds a number wherever it is read, proven from runtime values alone: a
 * block-scoped variable initialized where it is declared and never reassigned, whose value answers
 * a number, or an unassigned non-rest parameter of a closed local function whose every call hands
 * it a number (`numericParameter`). None of a pattern's, nor of a `var`, which reads `undefined`
 * before its declaration runs.
 */
function numericBinding(name: Identifier, depth: number): boolean {
  const binding = declaringOf(name)?.variable;
  if (
    binding === undefined ||
    !isIdentifier(binding.name) ||
    assignedTo(binding).length > 0 ||
    hasFunctionRedeclaration(binding, name.text)
  )
    return false;
  if (isParameterDeclaration(binding)) return numericParameter(binding, depth);
  return (
    isVariableDeclaration(binding) &&
    binding.initializer !== undefined &&
    isVariableDeclarationList(binding.parent) &&
    isBlockScoped(binding.parent) &&
    answersNumber(binding.initializer, depth)
  );
}

/**
 * Whether `binding`, an unassigned identifier parameter, receives a number from every call of its
 * owning local function (`localCallsOf`): at least one call, no spread up to its place, and each
 * call passing a value that answers a number or omitting it for a default that answers one.
 */
function numericParameter(binding: ParameterDeclaration, depth: number): boolean {
  if (binding.dotDotDotToken !== undefined) return false;
  const calls = localCallsOf(binding.parent);
  if (calls === undefined || calls.length === 0) return false;
  const index = runtimeParameterIndex(binding);
  return (
    index !== undefined && calls.every((call) => callAnswersNumber(call, index, binding, depth))
  );
}

/** The runtime argument index of `binding` on its function, past an erased `this` parameter. */
function runtimeParameterIndex(binding: ParameterDeclaration): number | undefined {
  const fn = binding.parent;
  if (!isFunctionDeclaration(fn) && !isFunctionExpression(fn) && !isArrowFunction(fn))
    return undefined;
  const runtime = fn.parameters.filter(
    (each) => !(isIdentifier(each.name) && each.name.text === 'this'),
  );
  const { name } = binding;
  if (
    !isIdentifier(name) ||
    runtime.some(
      (each) => each !== binding && isIdentifier(each.name) && each.name.text === name.text,
    )
  )
    return undefined;
  const index = runtime.indexOf(binding);
  return index === -1 ? undefined : index;
}

/** Whether `call` hands parameter `index` (`binding`) a value that answers a number. */
function callAnswersNumber(
  call: CallExpression,
  index: number,
  binding: ParameterDeclaration,
  depth: number,
): boolean {
  if (call.arguments.slice(0, index + 1).some((arg) => isSpreadElement(arg))) return false;
  const actual = call.arguments[index];
  if (actual === undefined)
    return binding.initializer !== undefined && answersNumber(binding.initializer, depth);
  return answersNumber(actual, depth);
}

/**
 * Every call expression that may invoke `fn`, where `fn` is an unexported local function whose
 * references are direct calls alone and no `eval`, `with` or `arguments` is read in its module.
 */
function localCallsOf(fn: Node): readonly CallExpression[] | undefined {
  const uses = moduleUses(fn.getSourceFile());
  if (uses.dynamicScope) return undefined;
  if (isFunctionDeclaration(fn)) return declarationCallsOf(fn, uses);
  if (isFunctionExpression(fn) || isArrowFunction(fn)) return expressionCallsOf(fn, uses);
  return undefined;
}

/** Direct calls of an unexported, unassigned local `FunctionDeclaration`; `undefined` if escaped. */
function declarationCallsOf(
  fn: FunctionDeclaration,
  uses: ModuleUses,
): readonly CallExpression[] | undefined {
  if (
    fn.name === undefined ||
    fn.body === undefined ||
    hasExportModifier(fn) ||
    assignedTo(fn).length > 0 ||
    hasFunctionRedeclaration(fn, fn.name.text) ||
    !closedDeclarationScope(fn) ||
    !(isSourceFile(fn.parent) || isBlock(fn.parent))
  )
    return undefined;
  const declared = declaredAt(fn.parent, fn.name.text);
  if (declared?.own !== fn || declared.namespaces !== undefined) return undefined;
  return directCallsOnly(uses.byTarget.get(fn) ?? [], fn.name);
}

/** The var scope in which a hoisted or duplicate function declaration can replace `binding`. */
function redeclarationScope(binding: Node): Node | undefined {
  if (isParameterDeclaration(binding))
    return isFunctionLikeDeclaration(binding.parent) ? binding.parent.body : undefined;
  if (isFunctionDeclaration(binding)) return enclosingVarScope(binding);
  if (!isVariableDeclaration(binding)) return undefined;
  return isVariableDeclarationList(binding.parent) && !isBlockScoped(binding.parent)
    ? enclosingVarScope(binding)
    : undefined;
}

/** The function body, static block, namespace or source file that owns `node`'s `var` bindings. */
function enclosingVarScope(node: Node): Node {
  for (let at = node.parent; ; at = at.parent) {
    if (isSourceFile(at) || isModuleBlock(at)) return at;
    if (isClassStaticBlockDeclaration(at)) return at.body;
    if (isFunctionLikeDeclaration(at) && at.body !== undefined) return at.body;
  }
}

/** Whether a function implementation of `name` shares `binding`'s var scope apart from `binding`. */
export function hasFunctionRedeclaration(binding: Node, name: string): boolean {
  const scope = redeclarationScope(binding);
  if (scope === undefined) return false;
  const pending: Node[] = [scope];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node !== scope && isFunctionDeclaration(node)) {
      if (node !== binding && node.body !== undefined && node.name?.text === name) return true;
      continue;
    }
    if (
      node !== scope &&
      (isFunctionLikeDeclaration(node) ||
        isClassDeclaration(node) ||
        isClassExpression(node) ||
        isModuleDeclaration(node))
    )
      continue;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Direct calls of an arrow or function expression invoked inline or held in a local constant. */
function expressionCallsOf(
  fn: ArrowFunction | FunctionExpression,
  uses: ModuleUses,
): readonly CallExpression[] | undefined {
  const selfCalls = ownExpressionCalls(fn, uses);
  if (selfCalls === undefined) return undefined;
  const { at, parent } = useOf(fn);
  if (isCallExpression(parent) && parent.expression === at) return [parent, ...selfCalls];
  if (!localConstantInitializer(parent, at)) return undefined;
  const holderCalls = directCallsOnly(uses.byTarget.get(parent) ?? [], parent.name);
  return holderCalls === undefined ? undefined : [...holderCalls, ...selfCalls];
}

/** Self-calls through a named function expression's own name; `undefined` if its name escapes. */
function ownExpressionCalls(
  fn: ArrowFunction | FunctionExpression,
  uses: ModuleUses,
): readonly CallExpression[] | undefined {
  if (!isFunctionExpression(fn) || fn.name === undefined) return [];
  return directCallsOnly(uses.byTarget.get(fn) ?? [], fn.name);
}

/** Whether `parent` is an unexported, unassigned block-scoped variable initialized to `at`. */
function localConstantInitializer(
  parent: Node,
  at: Node,
): parent is VariableDeclaration & { readonly name: Identifier } {
  return (
    isVariableDeclaration(parent) &&
    isIdentifier(parent.name) &&
    isExpression(at) &&
    parent.initializer === at &&
    isVariableDeclarationList(parent.parent) &&
    isBlockScoped(parent.parent) &&
    assignedTo(parent).length === 0 &&
    !hasExportModifier(parent.parent.parent) &&
    (!isVariableStatement(parent.parent.parent) || closedDeclarationScope(parent.parent.parent))
  );
}

/** Declarations at the file level of a script may be reached from other scripts. */
function closedDeclarationScope(declaration: Node): boolean {
  const { parent } = declaration;
  return !isSourceFile(parent) || isExternalModule(parent);
}

/** Whether `node` carries an `export` or `default` modifier. */
function hasExportModifier(node: Node): boolean {
  if (!isFunctionDeclaration(node) && !isVariableStatement(node)) return false;
  return node.modifiers?.some((modifier) => EXPORT_MODIFIERS.has(modifier.kind)) === true;
}

/**
 * Each call expression whose callee is a reference in `identifiers` other than `declaredName`;
 * `undefined` where any reference stands anywhere else than as a direct call's callee.
 */
function directCallsOnly(
  identifiers: readonly Identifier[],
  declaredName: Identifier,
): readonly CallExpression[] | undefined {
  const calls: CallExpression[] = [];
  for (const identifier of identifiers) {
    if (identifier === declaredName) continue;
    const { at, parent } = useOf(identifier);
    if (!isCallExpression(parent) || parent.expression !== at) return undefined;
    calls.push(parent);
  }
  return calls;
}

/** Each runtime export reference in `statement`, or nothing for type-only or re-export clauses. */
function exportedIdentifiers(statement: ExportDeclaration): readonly Identifier[] {
  if (
    statement.isTypeOnly ||
    statement.moduleSpecifier !== undefined ||
    statement.exportClause === undefined ||
    !isNamedExports(statement.exportClause)
  )
    return [];
  const identifiers: Identifier[] = [];
  for (const element of statement.exportClause.elements) {
    const target = element.propertyName ?? element.name;
    if (!element.isTypeOnly && isIdentifier(target)) identifiers.push(target);
  }
  return identifiers;
}

/** Records `identifier` under the declaration `declaringOf` resolves it to, if any. */
function recordBindingUse(identifier: Identifier, byTarget: Map<Node, Identifier[]>): void {
  const declared = declaringOf(identifier);
  const target = declared?.variable ?? declared?.own;
  if (target === undefined) return;
  const known = byTarget.get(target);
  if (known === undefined) byTarget.set(target, [identifier]);
  else known.push(identifier);
}

/** Visits one node of a module while collecting runtime binding references. */
function visitModuleNode(node: Node, pending: Node[], byTarget: Map<Node, Identifier[]>): boolean {
  if (isTypeOnly(node) || isImportDeclaration(node)) return false;
  if (isExportDeclaration(node)) {
    pending.push(...exportedIdentifiers(node));
    return false;
  }
  const dynamic =
    node.kind === SyntaxKind.WithStatement ||
    (isIdentifier(node) && readsBinding(node) && DYNAMIC_NAMES.has(node.text));
  if (isIdentifier(node) && readsBinding(node)) recordBindingUse(node, byTarget);
  node.forEachChild((child) => {
    pending.push(child);
  });
  return dynamic;
}

/** Each module's runtime binding references (`ModuleUses`), read once. */
function moduleUses(source: SourceFile): ModuleUses {
  const cached = USES.get(source);
  if (cached !== undefined) return cached;
  const byTarget = new Map<Node, Identifier[]>();
  let dynamicScope = false;
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (visitModuleNode(node, pending, byTarget)) dynamicScope = true;
  }
  const built: ModuleUses = { dynamicScope, byTarget };
  USES.set(source, built);
  return built;
}
