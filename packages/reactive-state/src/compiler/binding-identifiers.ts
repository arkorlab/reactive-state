import {
  type BindingName,
  type Identifier,
  isBindingElement,
  isIdentifier,
  isOmittedExpression,
  isVariableDeclaration,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

/** The parent of an outer pattern. Caching nested patterns would retain overlapping lists. */
function isOuterBinding(parent: Node | undefined): boolean {
  return parent !== undefined && !isBindingElement(parent);
}

/** The identifiers of each outer binding pattern, in source order. */
const PATTERN_IDENTIFIERS = new WeakMap<BindingName, readonly Identifier[]>();

/** The identifiers a binding declares: the name itself, or each name a pattern destructures. */
export function bindingIdentifiers(name: BindingName): readonly Identifier[] {
  if (isIdentifier(name)) {
    return [name];
  }
  const known = PATTERN_IDENTIFIERS.get(name);
  if (known !== undefined) return known;
  const ids = name.elements.flatMap((element) => {
    return isOmittedExpression(element) || !isBindingElement(element) || element.name === undefined
      ? []
      : bindingIdentifiers(element.name);
  });
  if (isOuterBinding(name.parent)) PATTERN_IDENTIFIERS.set(name, ids);
  return ids;
}

/** The declaration of the variable that binds `declared`, itself or by its pattern. */
export function variableOf(declared: Identifier): VariableDeclaration | undefined {
  let at: Node = declared.parent;
  while (isBindingElement(at)) {
    at = at.parent.parent;
  }
  return isVariableDeclaration(at) ? at : undefined;
}
