import {
  type Expression,
  type Identifier,
  type Node,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isVariableDeclaration,
  isVariableDeclarationList,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import type { SubclassChain } from './framed-constructors.ts';
import { framedMemberWritesOf } from './framed-member-writes.ts';
import { readsBinding } from './scope.ts';
import { isTypeSyntax } from './type-syntax.ts';

/** Written subclass identities keep no opaque class or prototype exposure. */
export function quietWriterClasses(target: Expression, chain: SubclassChain): boolean {
  const bindings = new Set<Node>();
  const selected = new Set<Node>();
  followWriterClass(target, bindings, selected);
  collectWriterBases(chain, bindings, selected);
  return !exposedWriterClass(target, bindings, selected);
}

/** Original source-written base references keep their lexical declarations. */
function collectWriterBases(chain: SubclassChain, bindings: Set<Node>, selected: Set<Node>): void {
  for (const declared of chain.classes) {
    bindings.add(declared);
    if (declared.name !== undefined) selected.add(declared.name);
    const heritage = declared.heritageClauses?.find(
      (clause) => clause.token === SyntaxKind.ExtendsKeyword,
    );
    if (heritage === undefined) continue;
    for (const parent of heritage.types) {
      if (isExpressionWithTypeArguments(parent))
        followWriterClass(parent.expression, bindings, selected);
    }
  }
}

/** Any other binding read may expose the constructor or its prototype. */
function exposedWriterClass(
  target: Expression,
  bindings: ReadonlySet<Node>,
  selected: ReadonlySet<Node>,
): boolean {
  const pending: Node[] = [target.getSourceFile()];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (isTypeSyntax(value)) continue;
    if (
      isIdentifier(value) &&
      readsBinding(value) &&
      !selected.has(value) &&
      bindings.has(frameDeclarationOf(value) as Node)
    )
      return true;
    value.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** A whole constant class alias carries only its original declaration chain. */
function followWriterClass(expression: Expression, bindings: Set<Node>, selected: Set<Node>): void {
  let value = unwrapped(expression);
  while (isIdentifier(value) && !selected.has(value)) {
    selected.add(value);
    const declared = frameDeclarationOf(value);
    if (declared === undefined) break;
    bindings.add(declared);
    if (
      (isVariableDeclaration(declared) || isClassDeclaration(declared)) &&
      declared.name !== undefined &&
      isIdentifier(declared.name)
    )
      selected.add(declared.name);
    if (
      !isVariableDeclaration(declared) ||
      !isVariableDeclarationList(declared.parent) ||
      !/^const\b/u.test(declared.parent.getText(declared.getSourceFile())) ||
      declared.initializer === undefined
    )
      break;
    value = unwrapped(declared.initializer);
  }
}

/** A selected retained owner keeps only its construction assignment and selected reader use. */
export function quietWriterOwner(owner: Expression, created: Expression): boolean {
  const root = unwrapped(owner);
  if (root === created) return true;
  const selected = streamPath(root);
  if (selected === undefined) return false;
  const binding = frameDeclarationOf(selected.root);
  if (binding === undefined) return false;
  const pending: Node[] = [root.getSourceFile()];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (isTypeSyntax(value)) continue;
    if (
      isIdentifier(value) &&
      readsBinding(value) &&
      frameDeclarationOf(value) === binding &&
      !safeHolderReference(value, selected.keys, root)
    )
      return false;
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const other = streamPath(value);
      if (
        value !== root &&
        other !== undefined &&
        frameDeclarationOf(other.root) === binding &&
        isPathPrefix(other.keys, selected.keys) &&
        !quietPathUse(value, created, other.keys.length === selected.keys.length)
      )
        return false;
    }
    value.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

function isPathPrefix(prefix: readonly string[], path: readonly string[]): boolean {
  return prefix.length <= path.length && prefix.every((key, index) => key === path[index]);
}

/** Reading a field from a prefix does not hand the containing object to another caller. */
function quietPathUse(value: Expression, created: Expression, exact: boolean): boolean {
  const { at, parent } = useOf(value);
  if (
    !exact &&
    (isExpressionStatement(parent) ||
      ((isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
        parent.expression === at &&
        frameMemberName(parent) !== undefined &&
        !calledAsMember(parent)))
  )
    return true;
  return originalAssignment(value, created, exact);
}

/** A direct method call can expose its receiver even if its arguments do not name it. */
function calledAsMember(value: Expression): boolean {
  const { at, parent } = useOf(value);
  return isCallExpression(parent) && parent.expression === at;
}

/** Only the source owner path and its writer's original holder assignment keep the root local. */
function safeHolderReference(
  value: Identifier,
  keys: readonly string[],
  root: Expression,
): boolean {
  const declaration = value.parent;
  if (
    (isFunctionDeclaration(declaration) || isVariableDeclaration(declaration)) &&
    declaration.name === value
  )
    return true;
  if (keys.length === 0) return value === root;
  const { at, parent } = useOf(value);
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return false;
  if (frameMemberName(parent) === keys[0]) return true;
  const use = useOf(parent);
  return (
    isBinaryExpression(use.parent) &&
    use.parent.left === use.at &&
    use.parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    literalHolds(use.parent.right, root)
  );
}

/** A prior straight-line assignment can replace the inherited member on this particular instance. */
export function writerMemberReplaced(owner: Expression, member: string): boolean {
  const path = streamPath(owner);
  if (path === undefined) return false;
  const declaration = frameDeclarationOf(path.root);
  if (declaration === undefined || !isVariableDeclaration(declaration)) return false;
  const keys = [...path.keys, member];
  return framedMemberWritesOf(owner.getSourceFile(), declaration).some((write) => {
    const statement = write.node.parent;
    if (!isExpressionStatement(statement) || statement.end > owner.pos || write.reopened)
      return false;
    if (
      write.path.length !== keys.length ||
      write.path.some((slot, i) => !(slot?.length === 1 && slot[0] === keys[i]))
    )
      return false;
    for (let at: Node = owner; at !== owner.getSourceFile(); at = at.parent) {
      if (at.parent === statement.parent) return true;
    }
    return false;
  });
}

/** A known fixed path preserves its lexical holder identity. */
function streamPath(
  expression: Expression,
): { root: Identifier; keys: readonly string[] } | undefined {
  let value = unwrapped(expression);
  const keys: string[] = [];
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key === undefined) return undefined;
    keys.unshift(key);
    value = unwrapped(value.expression);
  }
  return isIdentifier(value) ? { root: value, keys } : undefined;
}

/** A prefix's original holder assignment can contain the selected creation in its value. */
function originalAssignment(value: Expression, created: Expression, exact: boolean): boolean {
  const { at, parent } = useOf(value);
  if (
    !isBinaryExpression(parent) ||
    parent.left !== at ||
    parent.operatorToken.kind !== SyntaxKind.EqualsToken
  )
    return false;
  return exact ? unwrapped(parent.right) === created : literalHolds(parent.right, created);
}

/** The assigned value keeps a direct creation or an element of a plain literal holder. */
function literalHolds(assigned: Expression, value: Expression): boolean {
  let member: Node = value;
  for (;;) {
    const { at, parent } = useOf(member);
    if (at === assigned) return true;
    if (isArrayLiteralExpression(parent)) {
      member = parent;
      continue;
    }
    if (!isPropertyAssignment(parent) || parent.initializer !== at) return false;
    const holder = parent.parent;
    if (!isObjectLiteralExpression(holder) || isPrototypeEntry(parent)) return false;
    member = holder;
  }
}
