import {
  type Expression,
  type Identifier,
  isBlock,
  isExpressionWithTypeArguments,
  isIdentifier,
  isSourceFile,
  isTypeNode,
  isVariableDeclaration,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import { isFunctionLike } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { constantOf } from './declared-names.ts';
import { frameDeclarationOf } from './framed-bindings.ts';

/**
 * A `const` the code shows every use of (`map-get-answers.ts`, `own-iterators.ts`): its declaration,
 * the block it is declared in, and every use of its name there that reads its value — none in a
 * type, which reads nothing.
 */
export interface ClosedBinding {
  readonly declaration: VariableDeclaration & {
    readonly name: Identifier;
    readonly initializer: Expression;
  };
  readonly block: Node;
  readonly uses: readonly Identifier[];
}

/**
 * Every use of `name`, the binding of `declaration`, within `scope`, none in a type — but a class's
 * heritage, `extends (…)`, whose expression runs (`ExpressionWithTypeArguments`).
 */
function usesOf(
  scope: Node,
  name: Identifier,
  declaration: VariableDeclaration,
): readonly Identifier[] {
  const uses: Identifier[] = [];
  const visit = (node: Node): void => {
    if (isTypeNode(node) && !isExpressionWithTypeArguments(node)) {
      return;
    }
    if (node !== name && isIdentifier(node) && node.text === name.text) {
      uses.push(node);
    }
    node.forEachChild(visit);
  };
  visit(scope);
  return uses.filter((use) => frameDeclarationOf(use) === declaration);
}

/**
 * The `const` `value` names, declared by a plain name in a block or a module, with every use of it
 * (see above); none of anything else.
 */
export function closedBinding(value: Expression): ClosedBinding | undefined {
  const at = unwrapped(value);
  const declaration = isIdentifier(at) ? frameDeclarationOf(at) : undefined;
  if (
    declaration === undefined ||
    !isVariableDeclaration(declaration) ||
    !constantOf(declaration) ||
    !isIdentifier(declaration.name) ||
    declaration.initializer === undefined
  ) {
    return undefined;
  }
  const block = declaration.parent.parent.parent;
  if (!isBlock(block) && !isSourceFile(block)) {
    return undefined;
  }
  const named = declaration as ClosedBinding['declaration'];
  return { block, declaration: named, uses: usesOf(block, declaration.name, declaration) };
}

/** The statement of `block` that `node` stands in, where no function lies between them. */
export function statementIn(node: Node, block: Node): Node | undefined {
  let at = node;
  while (at.parent !== block) {
    if (isFunctionLike(at.parent) || isSourceFile(at.parent)) {
      return undefined;
    }
    at = at.parent;
  }
  return at;
}
