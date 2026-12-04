import {
  type Expression,
  type Identifier,
  type Node,
  isBinaryExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import type { SubclassChain } from './framed-constructors.ts';
import { readsBinding } from './scope.ts';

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
    const clauses = declared.heritageClauses;
    if (clauses === undefined) continue;
    for (const clause of clauses) {
      for (const parent of clause.types) {
        if (isExpressionWithTypeArguments(parent))
          followWriterClass(parent.expression, bindings, selected);
      }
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
    if (isTypeNode(value)) continue;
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
    if (isTypeNode(value)) continue;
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
        JSON.stringify(other.keys) === JSON.stringify(selected.keys) &&
        !originalAssignment(value, created)
      )
        return false;
    }
    value.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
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
    use.parent.right.pos <= root.pos &&
    root.end <= use.parent.right.end
  );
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

/** The original plain holder assignment exposes no existing instance before creation. */
function originalAssignment(value: Expression, created: Expression): boolean {
  const { at, parent } = useOf(value);
  return (
    isBinaryExpression(parent) &&
    parent.left === at &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    unwrapped(parent.right) === created
  );
}
