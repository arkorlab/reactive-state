import {
  type BindingName,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConstructorDeclaration,
  isDeleteExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isNonNullExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadElement,
  isTypeAssertion,
  isTypeOfExpression,
  isVariableDeclaration,
  isVoidExpression,
  type CallExpression,
  type NewExpression,
  type Node,
  type PropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { literalName } from './bounded.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { readsOf } from './local-module-reads.ts';
import { bindingIdentifiers } from './scope.ts';
import { declaringOf, memberName } from './write-declarations.ts';

/**
 * What a native transfer list may hold beyond the entries the code writes at its indexes, as
 * `transfer-writes.ts` reads a list binding: what the calls it meets are given, and, where it
 * escapes into what the scan does not follow — a method read off it and bound, a pattern taken
 * apart of it, a value it is stored in or returned as — any value a call in its scope is given.
 */

/** A whole list binding, or a named literal-container path retaining that same list. */
interface ListAlias {
  readonly name: Identifier;
  readonly path: readonly string[];
}

const LIMIT = { paths: 8 } as const;
const TRANSFER_OPTIONS: ReadonlySet<string> = new Set([
  'MessagePort.prototype.postMessage',
  'postMessage',
  'structuredClone',
  'Window.prototype.postMessage',
  'Worker.prototype.postMessage',
]);

/** The comparisons and tests that read a list without handing it on. */
const COMPARING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.InstanceOfKeyword,
]);

/**
 * What a list may hold beyond the entries the code writes at its indexes: each value a call it
 * meets is given — a method of it called, `transfer.push(entry)`, or a call it is handed to,
 * `Reflect.apply(push, transfer, [entry])` — through names declared of it whole; which methods put
 * what they are given in is left open, and when is not read. A list that escapes otherwise may hold
 * any value a call within its scope is given (`calledWith`).
 */
export function metEntries(list: Identifier): readonly Expression[] {
  const entries: Expression[] = [];
  const pending: ListAlias[] = [{ name: list, path: [] }];
  const seen = new Map<Node, Set<string>>();
  const scopes = new Set<Node>();
  for (let alias = pending.pop(); alias !== undefined; alias = pending.pop()) {
    const { name, path } = alias;
    const declared = declaringOf(name)?.variable;
    if (declared?.name === undefined) continue;
    const binding = bindingIdentifiers(declared.name).find((each) => each.text === name.text);
    if (binding === undefined) continue;
    const asked = JSON.stringify(path);
    const followed = seen.get(binding) ?? new Set<string>();
    if (followed.has(asked)) continue;
    if (followed.size >= LIMIT.paths) {
      scopes.add(scopeOf(declared));
      continue;
    }
    followed.add(asked);
    seen.set(binding, followed);
    const sourceFile = declared.getSourceFile();
    const isRead = readsOf(binding, sourceFile);
    const visit = (node: Node): void => {
      if (isRead(node)) {
        const met = metAt(node, path);
        entries.push(...met.given);
        pending.push(...met.aliases);
        if (met.escapes) scopes.add(scopeOf(declared));
      }
      node.forEachChild(visit);
    };
    sourceFile.forEachChild(visit);
  }
  return [...entries, ...[...scopes].flatMap((scope) => calledWith(scope))];
}

/**
 * What a read of a list meets: what a call of a method of it, or a call it is handed to, is given
 * beside it, a spread's spread value; a name declared of it whole; and whether it escapes.
 */
function metAt(
  read: Identifier,
  path: readonly string[],
): {
  readonly given: readonly Expression[];
  readonly aliases: readonly ListAlias[];
  readonly escapes: boolean;
} {
  const selected = selectedRead(read, path);
  if (selected === undefined) return { given: [], aliases: [], escapes: false };
  const container = containingLiteral(selected.value, selected.remaining);
  if (container === undefined) return { given: [], aliases: [], escapes: true };
  const { value: at, remaining } = container;
  const { parent } = at;
  const aliases =
    isVariableDeclaration(parent) && parent.initializer === at
      ? aliasesInBinding(parent.name, remaining)
      : undefined;
  if (aliases !== undefined) return { given: [], aliases, escapes: false };
  const call = joinedCall(at, remaining.length === 0);
  if (call !== undefined && nativeTransferOptions(call, at, remaining))
    return { given: [], aliases: [], escapes: false };
  const given = call?.arguments ?? [];
  return {
    given: given.flatMap((each) => {
      if (each === at) return [];
      return [isSpreadElement(each) ? each.expression : each];
    }),
    aliases: [],
    escapes: call === undefined && escapesAt(at),
  };
}

/** A call receives the list or its wrapper as an argument, or calls a method on the list itself. */
function joinedCall(
  at: Expression,
  wholeList: boolean,
): CallExpression | NewExpression | undefined {
  const { parent } = at;
  if (
    (isCallExpression(parent) || isNewExpression(parent)) &&
    parent.arguments?.includes(at) === true
  )
    return parent;
  if (!wholeList || (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)))
    return undefined;
  const call = parent.parent;
  return parent.expression === at && isCallExpression(call) && call.expression === parent
    ? call
    : undefined;
}

/** Native cloning and message sends read a transfer option's list without appending to it. */
function nativeTransferOptions(
  call: CallExpression | NewExpression,
  wrapper: Expression,
  path: readonly string[],
): boolean {
  if (path.length !== 1 || path[0] !== 'transfer') return false;
  const invocation = framedNativeArguments(call, TRANSFER_OPTIONS);
  const args = invocation?.args;
  return (
    invocation?.constructed === false &&
    args?.[1] === wrapper &&
    args.slice(0, 2).every((argument) => !isSpreadElement(argument))
  );
}

/** A containing binding supplies the list only through its matching original member path. */
function selectedRead(
  read: Identifier,
  path: readonly string[],
): { readonly value: Expression; readonly remaining: readonly string[] } | undefined {
  let at = wrappedRead(read);
  for (let index = 0; index < path.length; index += 1) {
    const { parent } = at;
    if (
      (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
      parent.expression !== at
    )
      return { value: at, remaining: path.slice(index) };
    const key = isPropertyAccessExpression(parent) ? parent.name.text : literalName(parent);
    if (key !== undefined && key !== path[index]) return undefined;
    at = wrappedRead(parent);
  }
  return { value: at, remaining: [] };
}

/** Named fields carry the list through literal wrappers. An unread key leaves its use open. */
function containingLiteral(
  value: Expression,
  path: readonly string[],
): { readonly value: Expression; readonly remaining: readonly string[] } | undefined {
  let at = wrappedRead(value);
  let keys = path;
  for (;;) {
    const { parent } = at;
    const property =
      (isPropertyAssignment(parent) && parent.initializer === at) ||
      (isShorthandPropertyAssignment(parent) && isIdentifier(at) && parent.name === at)
        ? parent
        : undefined;
    if (property === undefined || !isObjectLiteralExpression(property.parent))
      return { value: at, remaining: keys };
    const key = memberName(property.name);
    if (key === undefined) return undefined;
    keys = [key, ...keys];
    at = wrappedRead(property.parent);
  }
}

/** A whole binding or each fixed matching object selector retains the original list. */
function aliasesInBinding(
  binding: BindingName,
  path: readonly string[],
): readonly ListAlias[] | undefined {
  if (isIdentifier(binding)) return [{ name: binding, path }];
  // A pattern of the actual list keeps its existing whole-scope escape fallback.
  if (path.length === 0) return undefined;
  const aliases: ListAlias[] = [];
  for (const name of bindingIdentifiers(binding)) {
    const alias = retainingBinding(name, binding, path);
    if (alias !== undefined) aliases.push(alias);
  }
  return aliases;
}

/** Fixed object-binding selectors retain only the matching original container member path. */
function retainingBinding(
  name: Identifier,
  binding: BindingName,
  path: readonly string[],
): ListAlias | undefined {
  const keys: string[] = [];
  for (let at: Node = name; at !== binding;) {
    const element = at.parent;
    if (
      !isBindingElement(element) ||
      element.dotDotDotToken !== undefined ||
      !isObjectBindingPattern(element.parent)
    )
      return undefined;
    let key: string | undefined;
    if (element.propertyName !== undefined) key = memberName(element.propertyName);
    else if (element.name !== undefined && isIdentifier(element.name)) key = element.name.text;
    if (key === undefined) return undefined;
    keys.unshift(key);
    at = element.parent;
  }
  return keys.length <= path.length && keys.every((key, index) => key === path[index])
    ? { name, path: path.slice(keys.length) }
    : undefined;
}

/** The read and its erased surrounding wrappers share one runtime value. */
function wrappedRead(value: Expression): Expression {
  let at = value;
  while (isWrapper(at.parent)) at = at.parent;
  return at;
}

/**
 * Whether a read of a list hands it on otherwise than the walk follows: none of reading its length
 * or an index, writing a member of it, copying its entries out, looping over it, or comparing it.
 */
function escapesAt(at: Expression): boolean {
  const { parent } = at;
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent))
    return parent.expression === at && !ownMemberUse(parent);
  return !(
    (isSpreadElement(parent) && isArrayLiteralExpression(parent.parent)) ||
    (isPropertyAssignment(parent) && parent.initializer === at) ||
    isShorthandPropertyAssignment(parent) ||
    ((isForOfStatement(parent) || isForInStatement(parent)) && parent.expression === at) ||
    isTypeOfExpression(parent) ||
    isVoidExpression(parent) ||
    (isBinaryExpression(parent) && COMPARING.has(parent.operatorToken.kind))
  );
}

/** A member of a list read as its length or an index, or written or deleted, not taken away. */
function ownMemberUse(access: ElementAccessExpression | PropertyAccessExpression): boolean {
  const { parent } = access;
  if (
    (isBinaryExpression(parent) && parent.left === access) ||
    isDeleteExpression(parent) ||
    isTypeOfExpression(parent) ||
    isVoidExpression(parent)
  )
    return true;
  const key = isPropertyAccessExpression(access) ? access.name.text : literalName(access);
  return key === 'length' || (key !== undefined && String(Number(key)) === key);
}

/** The function a list's declaration is in, whose calls may put what they are given in, or the module. */
function scopeOf(node: Node): Node {
  let at = node.parent;
  while (
    !isSourceFile(at) &&
    !isFunctionDeclaration(at) &&
    !isFunctionExpression(at) &&
    !isArrowFunction(at) &&
    !isMethodDeclaration(at) &&
    !isConstructorDeclaration(at) &&
    !isGetAccessorDeclaration(at) &&
    !isSetAccessorDeclaration(at)
  )
    at = at.parent;
  return at;
}

/** Every value a call or a construction within `scope` is given, a spread's spread value. */
function calledWith(scope: Node): readonly Expression[] {
  const given: Expression[] = [];
  const visit = (node: Node): void => {
    if ((isCallExpression(node) || isNewExpression(node)) && node.arguments !== undefined) {
      for (const each of node.arguments) given.push(isSpreadElement(each) ? each.expression : each);
    }
    node.forEachChild(visit);
  };
  scope.forEachChild(visit);
  return given;
}

/** Whether `node` only wraps what it holds: parentheses, a type assertion, a non-null assertion. */
function isWrapper(node: Node): node is Expression {
  return (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isSatisfiesExpression(node) ||
    isNonNullExpression(node) ||
    isTypeAssertion(node)
  );
}
