import {
  type CallExpression,
  type Expression,
  isArrayBindingPattern,
  isAsExpression,
  isBindingElement,
  isComputedPropertyName,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isIndexedAccessTypeNode,
  isJsxAttribute,
  isJsxClosingElement,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isLiteralTypeNode,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isSatisfiesExpression,
  isStringLiteral,
  isTypeReferenceNode,
  isVariableDeclaration,
  type Identifier,
  type Node,
  type SourceFile,
  type Statement,
} from 'typescript/ast';
import type { API } from 'typescript/sync';

import { isTypeNode } from '../../src/compiler/type-nodes.ts';
import { parseModule } from '../../src/compiler/typescript.ts';

/**
 * What the readers of a compile's outputs share (`boundary-description.ts`): how an output is
 * parsed and walked, how a construct none of them knows is told, and how a type or a name reads.
 */

/** The widest a construct is quoted where a reader throws. */
const QUOTE = { width: 160 } as const;

/** The module the browser's half of the framework is, which a client and a view import. */
export const RUNTIME = '@arkorlab/reactive-state/react';

/** Throws that `file` holds `node`, `what` a reader does not know, quoting the node. */
export function unknownConstruct(file: string, node: Node, what: string): never {
  const text = node.getText(node.getSourceFile()).replaceAll(/\s+/gu, ' ').trim();
  const quoted = text.length > QUOTE.width ? `${text.slice(0, QUOTE.width)}…` : text;
  throw new Error(`${file}: ${what} the boundary reader does not know: ${quoted}`);
}

/** What `read` makes of `text`, the output at `file`, parsed as the compiler parses a module. */
export function parsedOutput<T>(
  api: API,
  file: string,
  text: string,
  read: (sourceFile: SourceFile) => T,
): T {
  using parsed = parseModule(api, file, text);
  return read(parsed.sourceFile);
}

/** Every node under `root`, `root` first, in the order the text holds them: none of a type's. */
export function nodesUnder(root: Node): readonly Node[] {
  const nodes: Node[] = [];
  const stack: Node[] = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    nodes.push(node);
    const children: Node[] = [];
    node.forEachChild((child) => {
      if (!isTypeNode(child)) children.push(child);
    });
    stack.push(...children.toReversed());
  }
  return nodes;
}

/** The identifiers under `root` that read a value: none that names a property, or declares. */
export function readsUnder(root: Node): readonly Identifier[] {
  return nodesUnder(root).filter((node): node is Identifier => isIdentifier(node) && reads(node));
}

/** Whether `identifier` reads a value where it stands, not names a member or a declaration. */
function reads(identifier: Identifier): boolean {
  const { parent } = identifier;
  if (isPropertyAccessExpression(parent)) return parent.name !== identifier;
  if (isPropertyAssignment(parent) || isPropertySignatureDeclaration(parent)) {
    return parent.name !== identifier;
  }
  if (isJsxOpeningElement(parent) || isJsxSelfClosingElement(parent)) {
    return parent.tagName !== identifier;
  }
  return !(
    isBindingElement(parent) ||
    isJsxAttribute(parent) ||
    isJsxClosingElement(parent) ||
    isParameterDeclaration(parent) ||
    isFunctionDeclaration(parent) ||
    (isVariableDeclaration(parent) && parent.name === identifier)
  );
}

/** The key of a state a type names, `States["k"]`; none of another type. */
export function stateKeyOf(type: Node | undefined): string | undefined {
  if (type === undefined || !isIndexedAccessTypeNode(type)) return undefined;
  const { indexType, objectType } = type;
  if (
    !isTypeReferenceNode(objectType) ||
    !isIdentifier(objectType.typeName) ||
    objectType.typeName.text !== 'States' ||
    !isLiteralTypeNode(indexType) ||
    !isStringLiteral(indexType.literal)
  ) {
    return undefined;
  }
  return indexType.literal.text;
}

/** The text a property's name spells: of a name, a string or a computed string; none of another. */
export function nameOf(name: Node | undefined): string | undefined {
  if (name === undefined) return undefined;
  if (isIdentifier(name) || isStringLiteral(name)) return name.text;
  return isComputedPropertyName(name) && isStringLiteral(name.expression)
    ? name.expression.text
    : undefined;
}

/** Whether `node` holds `inner` as a state's call may stand before it is declared: `(…)`, `… as T`. */
function wraps(node: Node, inner: Node): node is Expression {
  return (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isSatisfiesExpression(node) ||
    (isElementAccessExpression(node) && node.expression === inner)
  );
}

/**
 * The binding a state's call, `call` at `file`, is declared by: `const [open, setOpen] = useState(…)`
 * names it `open`, `const [, setValue] = …` `setValue`, `const third = useState(3)[0]` `third`. A
 * call no declaration binds throws: nothing would name its measure.
 */
export function stateBinding(call: CallExpression, file: string): string {
  let node: Expression = call;
  while (wraps(node.parent, node)) node = node.parent;
  const { parent } = node;
  const name =
    isVariableDeclaration(parent) && parent.initializer === node ? parent.name : undefined;
  if (name !== undefined && isIdentifier(name)) return name.text;
  const elements = name !== undefined && isArrayBindingPattern(name) ? name.elements : [];
  for (const element of elements) {
    if (isBindingElement(element) && element.name !== undefined && isIdentifier(element.name)) {
      return element.name.text;
    }
  }
  return unknownConstruct(file, call, 'a state of no binding');
}

/** A tag or a type as written, white space left out: `Foo.Bar`. */
export function compact(node: Node, sourceFile: SourceFile): string {
  return node.getText(sourceFile).replaceAll(/\s+/gu, '');
}

/** Whether `statement` is a directive: `'use client'`, `'use memo'`. */
export function isDirective(statement: Statement): boolean {
  return isExpressionStatement(statement) && isStringLiteral(statement.expression);
}

/** `values` in order, each once. */
export function distinct(values: Iterable<string>): string[] {
  return [...new Set(values)];
}
