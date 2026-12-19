import {
  type Expression,
  type Identifier,
  type ImportDeclaration,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isComputedPropertyName,
  isElementAccessExpression,
  isEnumDeclaration,
  isExportDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isInterfaceDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamespaceImport,
  isNoSubstitutionTemplateLiteral,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeAssertion,
  isTypeOfExpression,
  isTypeParameterDeclaration,
  isVariableStatement,
  type ModuleDeclaration,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { holdsValues, mergedExports, namespaceStatements } from './local-type-namespaces.ts';
import { bindingIdentifiers, freeReads, hoistedIn, readsBinding } from './scope.ts';
import { isTypeNode } from './type-nodes.ts';
import { isAmbient } from './type-syntax.ts';
import { isTakenApart, useOf } from './uses.ts';

/**
 * What of a module's code makes code of the text it is given — the globals `eval` and `Function`,
 * what made a function, Node's `require` and what loads its modules — or reaches it otherwise than
 * by the name the code reads it by: the global object, or Node's `process`, held or handed on.
 * A module that runs anywhere alike holds none (`modules.ts`): a dynamic site's code calls a
 * `shared` module's functions of what a view sends, on the authority.
 */

/** The objects whose members are the globals: `globalThis`, `self`, `window`, Node's `global`. */
export const GLOBAL_OBJECTS: ReadonlySet<string> = new Set([
  'global',
  'globalThis',
  'self',
  'window',
]);

/**
 * What makes code of text, or loads a module of a name, by the names a global's read goes by:
 * `eval`, `Function`; Node's `require`, and what of `process` loads a module or binds one.
 */
const CODE_PATHS: ReadonlySet<string> = new Set([
  'eval',
  'Function',
  'process._linkedBinding',
  'process.binding',
  'process.dlopen',
  'process.getBuiltinModule',
  'process.mainModule',
  'require',
]);

/** The globals that hold what makes code of text, by a member of a name: the global object, `process`. */
const HOLDERS: ReadonlySet<string> = new Set([...GLOBAL_OBJECTS, 'process']);

/** The operators that compare what they are given, which hold neither. */
const COMPARING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/**
 * Whether `node` reads what makes code of text as it runs (`CODE_PATHS`) — by its name, as a member
 * of the global object, `globalThis.eval`, by the key a pattern takes it apart by, `const { eval:
 * run } = globalThis`, or by one a read of the language's is given, `Reflect.get(…, 'eval')` — and
 * calls it, holds it, hands it on, but to test what a value is, `typeof Function`, `value
 * instanceof Function`; holds or hands on what holds it (`HOLDERS`) — `const globals = globalThis`,
 * `globalThis[key]` — but to read a member of it by a name; or reads what made a value,
 * `fn.constructor`, but to compare it, or read its name.
 */
export function readsCodeGlobal(node: Node): boolean {
  // The holder's own read answers whether taking it apart reaches code. A property of another
  // value, `const { self } = options`, is that value's, but its constructor still reaches code.
  if (patternKey(node) === 'constructor' || readsCodeKey(node)) {
    return true;
  }
  const path = globalPathOf(node)?.join('.');
  if (path !== undefined && CODE_PATHS.has(path)) {
    const { at, parent } = useOf(node);
    return !(
      isTypeOfExpression(parent) ||
      (isBinaryExpression(parent) &&
        parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword &&
        parent.right === at)
    );
  }
  if (path !== undefined && HOLDERS.has(path)) {
    return escapes(node);
  }
  return readsConstructor(node);
}

/** Bound retained names per node even when the source has a long chain of member accesses. */
const CACHE_LIMIT = { names: 4 } as const;

/** The lexical global path of a syntax node, or a miss for an expression with no global root. */
const GLOBAL_PATHS = new WeakMap<Node, readonly string[] | null>();

/**
 * The names a read of a global goes by, the global first — `crypto`, `subtle` of `crypto.subtle`,
 * of `globalThis.crypto.subtle` too, the global object read past — by its name or by text in
 * brackets, past a comma's first operands, `(0, Reflect.get)`, and a cast in angle brackets, which
 * `unwrapped` leaves, `(<any>globalThis).eval`; none of what reads no global, or by a key the code
 * computes. A name is the global's
 * where no declaration in scope gives it, though one elsewhere in the module does (`scopedGlobal`).
 */
export function globalPathOf(node: Node): readonly string[] | undefined {
  const known = GLOBAL_PATHS.get(node);
  if (known !== undefined) return known ?? undefined;
  const path = readGlobalPath(node);
  if (path === undefined || path.length <= CACHE_LIMIT.names) {
    GLOBAL_PATHS.set(node, path ?? null);
  }
  return path;
}

function readGlobalPath(node: Node): readonly string[] | undefined {
  const names: string[] = [];
  let each = node;
  for (;;) {
    if (isPropertyAccessExpression(each)) {
      names.unshift(each.name.text);
      each = unwrapped(each.expression);
    } else if (isElementAccessExpression(each)) {
      const key = textOf(unwrapped(each.argumentExpression));
      if (key === undefined) {
        return undefined;
      }
      names.unshift(key);
      each = unwrapped(each.expression);
    } else if (isBinaryExpression(each) && each.operatorToken.kind === SyntaxKind.CommaToken) {
      // A comma's value is its last operand: `(0, Reflect.get)` is `Reflect.get`.
      each = unwrapped(each.right);
    } else if (isTypeAssertion(each)) {
      // `unwrapped` leaves a cast in angle brackets: `(<any>globalThis).eval` is `globalThis.eval`.
      each = unwrapped(each.expression);
    } else {
      break;
    }
  }
  const root = globalRootOf(each);
  if (root === undefined) {
    return undefined;
  }
  const path = [root, ...names];
  // `globalThis.window.eval` is `eval`.
  while (path.length > 1 && GLOBAL_OBJECTS.has(path[0] ?? '')) {
    path.shift();
  }
  return path;
}

/**
 * The global `node` names, where it reads a binding and no declaration in scope gives the name
 * (`globalOf`, `scopedGlobal`); none of another node.
 */
function globalRootOf(node: Node): string | undefined {
  return isIdentifier(node) && readsBinding(node)
    ? (globalOf(node) ?? scopedGlobal(node))
    : undefined;
}

/** Each module's reads of a name no declaration where they stand gives (`globalReadsOf`). */
const GLOBAL_READS = new WeakMap<SourceFile, ReadonlySet<Identifier>>();

/**
 * The global `name` reads where no declaration in scope gives its name, though one elsewhere in the
 * module does — `Function` of `run` beside `function unrelated(Function: unknown) {}` — as a `shared`
 * module may: `globalOf` reads a module whole, of which a component's walk refuses such a read.
 * None of a read a declaration in scope gives.
 */
function scopedGlobal(name: Identifier): string | undefined {
  const file = name.getSourceFile();
  let reads = GLOBAL_READS.get(file);
  if (reads === undefined) {
    reads = globalReadsOf(file);
    GLOBAL_READS.set(file, reads);
  }
  return reads.has(name) ? name.text : undefined;
}

/**
 * The reads in `file`'s code of a name no declaration where they stand gives: none around them
 * (`freeReads`), nor the module's own (`scopeNames`), nor, in a namespace's body, the namespace's
 * (`namespaceReads`).
 */
function globalReadsOf(file: SourceFile): ReadonlySet<Identifier> {
  const reads = new Set<Identifier>();
  readsIn(file.statements, scopeNames(file.statements, file.statements), reads);
  return reads;
}

/**
 * The reads in `file`'s code of a name no function, block, `catch` or namespace's body around them
 * declares (`freeReads`, `namespaceReads`): a read of the module's own name — an import's — is one,
 * where no namespace declares the name again; and a read of a global.
 */
export function unshadowedReads(file: SourceFile): ReadonlySet<Identifier> {
  const reads = new Set<Identifier>();
  readsIn(file.statements, new Set(), reads);
  return reads;
}

/**
 * Into `reads`, the reads in `statements` of a name none of `names` is, nor a declaration around
 * them gives (`freeReads`): of a namespace's, the names in its body's scope too (`namespaceReads`).
 */
function readsIn(
  statements: readonly Statement[],
  names: ReadonlySet<string>,
  reads: Set<Identifier>,
): void {
  for (const statement of statements) {
    if (isModuleDeclaration(statement)) {
      namespaceReads(statement, names, reads);
    } else if (!isErased(statement)) {
      for (const read of freeReads(statement)) {
        if (!names.has(read.text)) {
          reads.add(read);
        }
      }
    }
  }
}

/**
 * Into `reads`, the reads in `namespace`'s body of a name none of `names` is, nor the body gives:
 * what it declares, what the bodies it merges with export (`namespaceStatements`), and of a dotted
 * name, `namespace A.B {}`, the namespace it declares within another, `B`, and what the bodies of
 * `A` export, which are all that `A`'s body, this one, sees.
 */
function namespaceReads(
  namespace: ModuleDeclaration,
  names: ReadonlySet<string>,
  reads: Set<Identifier>,
): void {
  const { body } = namespace;
  if (body !== undefined && isModuleDeclaration(body)) {
    const outer = scopeNames(mergedExports(namespace), []);
    namespaceReads(body, widened(names, [...namesOf(body), ...outer]), reads);
  } else if (body !== undefined && isModuleBlock(body)) {
    const own = scopeNames(namespaceStatements(body), body.statements);
    readsIn(body.statements, widened(names, own), reads);
  }
}

/** `names` and `more`, of an inner scope of names more than the outer one's. */
function widened(names: ReadonlySet<string>, more: Iterable<string>): ReadonlySet<string> {
  const all = new Set(names);
  for (const name of more) {
    all.add(name);
  }
  return all;
}

/**
 * The names a scope gives a value — the module's top level, a namespace's body: what `declared`
 * declare — a variable, a function, a class, an enum, a namespace — or import, and the `var`s of
 * the blocks of `own`, the scope's own statements, which are the scope's. A nested namespace's
 * `var`s are that namespace's. An ambient declaration gives none (`isAmbient`).
 */
function scopeNames(
  declared: readonly Statement[],
  own: readonly Statement[],
): ReadonlySet<string> {
  const names = new Set(declared.flatMap((statement) => namesOf(statement)));
  const code = own.filter((statement) => !isModuleDeclaration(statement));
  for (const declaration of hoistedIn(code)) {
    if (isAmbient(declaration)) {
      continue;
    }
    for (const name of bindingIdentifiers(declaration.name)) {
      names.add(name.text);
    }
  }
  return names;
}

/**
 * The names a statement of a module's top level, or of a namespace's body, declares or imports:
 * none of an ambient one, which emits nothing — `declare const process: unknown`, `declare
 * namespace process { … }` — so that a read of its name is the global's, where nothing else gives
 * the name. A namespace written without `declare` gives its name where it holds a value
 * (`holdsValues`), as TypeScript emits it; an ambient one merged with a function, a class or an
 * enum leaves the name theirs.
 */
function namesOf(statement: Statement): readonly string[] {
  if (isAmbient(statement)) {
    return [];
  }
  if (isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      bindingIdentifiers(declaration.name).map((name) => name.text),
    );
  }
  if (isImportDeclaration(statement)) {
    return importedNames(statement);
  }
  if (isModuleDeclaration(statement)) {
    return isIdentifier(statement.name) && holdsValues(statement) ? [statement.name.text] : [];
  }
  if (
    isFunctionDeclaration(statement) ||
    isClassDeclaration(statement) ||
    isEnumDeclaration(statement) ||
    isImportEqualsDeclaration(statement)
  ) {
    return statement.name !== undefined && isIdentifier(statement.name)
      ? [statement.name.text]
      : [];
  }
  return [];
}

/** The names an import gives a value: none of an import of a type alone, `import type`, `{ type T }`. */
function importedNames(declaration: ImportDeclaration): readonly string[] {
  const clause = declaration.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return [];
  }
  const own = clause.name === undefined ? [] : [clause.name.text];
  const named = clause.namedBindings;
  if (named === undefined) {
    return own;
  }
  if (isNamespaceImport(named)) {
    return [...own, named.name.text];
  }
  return [
    ...own,
    ...named.elements.filter((element) => !element.isTypeOnly).map((element) => element.name.text),
  ];
}

/**
 * Where `node` is used as the value it gives: past what wraps it (`useOf`) and the commas it is the
 * last operand of, whose value it is — `(0, node).get` uses it as `.get`'s receiver.
 * As an earlier operand it is used by the comma alone.
 */
export function lastOperandUse(node: Node): { readonly at: Node; readonly parent: Node } {
  let use = useOf(node);
  while (
    isBinaryExpression(use.parent) &&
    use.parent.operatorToken.kind === SyntaxKind.CommaToken &&
    use.parent.right === use.at
  )
    use = useOf(use.parent);
  return use;
}

/**
 * Whether `node`, what holds what makes code of text (`HOLDERS`), is held or handed on where it
 * stands — but read a member of by a name, `globalThis.crypto`, tested, `typeof process`, compared,
 * or asked of a name, `'x' in globalThis` — so that what the code reaches of it, it reaches by a key
 * the compile cannot read.
 */
function escapes(node: Node): boolean {
  const { at, parent } = useOf(node);
  if (isPropertyAccessExpression(parent) && parent.expression === at) {
    return false;
  }
  if (isElementAccessExpression(parent) && parent.expression === at) {
    return textOf(unwrapped(parent.argumentExpression)) === undefined;
  }
  if (isTypeOfExpression(parent)) {
    return false;
  }
  return !(
    isBinaryExpression(parent) &&
    (COMPARING.has(parent.operatorToken.kind) ||
      (parent.operatorToken.kind === SyntaxKind.InKeyword && parent.right === at))
  );
}

/**
 * Whether `node` reads what made a value — `fn.constructor`, `fn['constructor']`, `Function` of a
 * function — but to compare it, or to read its name, `value.constructor.name`.
 */
function readsConstructor(node: Node): boolean {
  let key: string | undefined;
  if (isPropertyAccessExpression(node)) {
    key = node.name.text;
  } else if (isElementAccessExpression(node)) {
    key = textOf(unwrapped(node.argumentExpression));
  }
  if (key !== 'constructor') {
    return false;
  }
  const { at, parent } = useOf(node);
  const isNamed =
    isPropertyAccessExpression(parent) && parent.expression === at && parent.name.text === 'name';
  return !(isNamed || (isBinaryExpression(parent) && COMPARING.has(parent.operatorToken.kind)));
}

/** The functions of globals that read a member of what they are given by the key given next. */
const KEY_READERS: ReadonlySet<string> = new Set([
  'Object.getOwnPropertyDescriptor',
  'Reflect.get',
  'Reflect.getOwnPropertyDescriptor',
]);

/**
 * Whether `node` is a call that reads a member by the key `'constructor'` of a function of the
 * language's that reads by key (`KEY_READERS`), read by names and not by how the code writes the
 * call: it writes the text among its arguments, and holds a reader in its callee or in an
 * argument — called, borrowed through `call`, `apply` or `bind`, handed to `Reflect.apply`, bound,
 * in a list. `Reflect.get(fn, 'constructor')` is one, and so is `Reflect.get.call(fn, 'constructor')`
 * though the text is the `this`. A key the code does not write is not read, and a reader the code
 * holds by a name of its own is not followed. A global holder's own read is checked where it is
 * handed on; the same key on another object is that object's ordinary entry.
 */
function readsCodeKey(node: Node): boolean {
  return (
    isCallExpression(node) &&
    node.arguments.some((each) => namesConstructor(each)) &&
    [node.expression, ...node.arguments].some((each) => holdsReader(each))
  );
}

/** Whether a node, or a part of it that runs, is the text `'constructor'`: a type names no key. */
function namesConstructor(node: Node): boolean {
  if (isErased(node)) {
    return false;
  }
  let found = textOf(node) === 'constructor';
  node.forEachChild((child) => {
    found ||= namesConstructor(child);
  });
  return found;
}

/**
 * Whether an expression is a key reader of the language's, or holds one as a member read of it, a
 * call it is made by or is given to, a list, a comma or a cast.
 */
function holdsReader(expression: Expression): boolean {
  let each = unwrapped(expression);
  while (!KEY_READERS.has(globalPathOf(each)?.join('.') ?? '')) {
    if (
      isTypeAssertion(each) ||
      isSpreadElement(each) ||
      isPropertyAccessExpression(each) ||
      isElementAccessExpression(each)
    ) {
      each = unwrapped(each.expression);
    } else {
      return partsOf(each).some((part) => holdsReader(part));
    }
  }
  return true;
}

/** What a call, a list or a comma is made of: the function and its arguments, the elements, the operands. */
function partsOf(expression: Expression): readonly Expression[] {
  if (isCallExpression(expression)) return [expression.expression, ...expression.arguments];
  if (isArrayLiteralExpression(expression)) return expression.elements;
  return isBinaryExpression(expression) ? [expression.left, expression.right] : [];
}

/**
 * Whether `node` is erased from what runs, or names what it imports or exports alone: a type — but
 * `f<T>` and a class's `extends`, which read their expression — an import, an export of names.
 */
export function isErased(node: Node): boolean {
  return (
    (isTypeNode(node) && !isExpressionWithTypeArguments(node)) ||
    isTypeAliasDeclaration(node) ||
    isInterfaceDeclaration(node) ||
    isTypeParameterDeclaration(node) ||
    isImportDeclaration(node) ||
    isExportDeclaration(node)
  );
}

/**
 * The key a pattern takes what it binds or assigns apart by — `eval` of `const { eval: run } =
 * globalThis`, of `({ eval: run } = globalThis)`, of `{ ['eval']: run }` — where the code writes
 * it; none of another node.
 */
export function patternKey(node: Node): string | undefined {
  let key: Node | undefined;
  if (isBindingElement(node) && isObjectBindingPattern(node.parent)) {
    key = node.propertyName ?? node.name;
  } else if (
    (isPropertyAssignment(node) || isShorthandPropertyAssignment(node)) &&
    isTakenApart(node.parent)
  ) {
    key = node.name;
  }
  if (key === undefined || isIdentifier(key)) {
    return key?.text;
  }
  return textOf(isComputedPropertyName(key) ? unwrapped(key.expression) : key);
}

/** The text `node` writes, a string, past a cast in angle brackets; none of another node. */
function textOf(node: Node): string | undefined {
  let written = node;
  while (isTypeAssertion(written)) {
    written = unwrapped(written.expression);
  }
  return isStringLiteral(written) || isNoSubstitutionTemplateLiteral(written)
    ? written.text
    : undefined;
}

export { useOf } from './uses.ts';
