import {
  type BindingElement,
  type ClassDeclaration,
  type Expression,
  type Identifier,
  type FunctionDeclaration,
  isArrayBindingPattern,
  isBindingElement,
  isCallExpression,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isEnumDeclaration,
  isIdentifier,
  isFunctionDeclaration,
  isFunctionExpression,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isModuleDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type ParameterDeclaration,
  type Statement,
  type TypeNode,
  type VariableDeclaration,
  isSignatureDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import {
  erased,
  exportedElsewhere,
  hasEnumMember,
  statementsOf,
  valueName,
} from './namespace-merges.ts';
import { constantValue } from './numbers.ts';
import { bindingIdentifiers, hoistedIn, isBlockScoped } from './scope.ts';

/** Written binding paths and constant keys, keeping the scope of each original syntax node. */

export type FrameBinding = ParameterDeclaration | VariableDeclaration;
export type FrameDeclaration = FrameBinding | FunctionDeclaration | ClassDeclaration;

export interface FrameSelection {
  readonly binding: FrameBinding;
  readonly keys: readonly string[];
}

export interface FrameTypeSelection {
  readonly type: TypeNode;
  readonly keys: readonly string[];
}

const RESOLVING_KEYS = new WeakSet<Node>();

/** The vars each function body, static block or source file holds, by the node that holds them. */
const HOISTED = new WeakMap<Node, readonly VariableDeclaration[]>();

/** The declaration each identifier names (`frameDeclarationOf`), `undefined` where none, by node. */
const DECLARATIONS = new WeakMap<Identifier, FrameDeclaration | undefined>();

/** What each block's statements declare (`declaredBy`), by the node that holds them. */
const DECLARED = new WeakMap<Node, ReadonlyMap<string, FrameDeclaration | null>>();

/** The stable member name recorded after a framed read is classified, including coercion calls. */
export function framedInputName(node: Node): string {
  return (
    frameMemberName(node) ??
    (isCallExpression(node) ? frameMemberName(unwrapped(node.expression)) : undefined) ??
    'toString'
  );
}

/** The written, immutable name of a member or a destructured object field. */
export function frameMemberName(node: Node): string | undefined {
  if (isPropertyAccessExpression(node)) return node.name.text;
  if (isElementAccessExpression(node)) return constantKey(node.argumentExpression);
  if (!isBindingElement(node) || !isObjectBindingPattern(node.parent)) return undefined;
  const name = node.propertyName ?? node.name;
  if (name === undefined) return undefined;
  if (isIdentifier(name)) return name.text;
  if (isComputedPropertyName(name)) return constantKey(name.expression);
  return isStringLiteral(name) || isNoSubstitutionTemplateLiteral(name) || isNumericLiteral(name)
    ? constantKey(name)
    : undefined;
}

/** The parameter or variable nearest a read, including names taken apart by a binding pattern. */
export function frameBindingOf(name: Identifier): FrameSelection | undefined {
  const binding = frameDeclarationOf(name);
  return binding !== undefined &&
    (isParameterDeclaration(binding) || isVariableDeclaration(binding))
    ? selectedBinding(binding, name.text)
    : undefined;
}

/**
 * The nearest written value declaration, with unsupported own expression names, and the enums,
 * namespaces and import aliases of a scope, kept opaque.
 */
export function frameDeclarationOf(name: Identifier): FrameDeclaration | undefined {
  if (DECLARATIONS.has(name)) return DECLARATIONS.get(name);
  const found = declarationAbove(name);
  DECLARATIONS.set(name, found);
  return found;
}

function declarationAbove(name: Identifier): FrameDeclaration | undefined {
  // Read once: each read of a native node's text decodes the string again, at every scope up.
  const { text } = name;
  let within: Node = name;
  for (let at: Node = name.parent; ; within = at, at = at.parent) {
    const binding = localBinding(at, within, text);
    if (binding === null) return undefined;
    if (binding !== undefined) return binding;
    if (isSourceFile(at)) return undefined;
  }
}

/** The container a binding element selects from, before it reads its own final member. */
export function frameBindingContainer(element: BindingElement): FrameSelection | undefined {
  const selected = element.dotDotDotToken === undefined ? elementSelection(element) : undefined;
  return selected === undefined ? undefined : { ...selected, keys: selected.keys.slice(0, -1) };
}

/** The written type of an expression, selecting members after following lexical variable aliases. */
export function frameTypeOf(
  node: Expression,
  acceptsBinding?: (name: Identifier, binding: FrameBinding) => boolean,
): FrameTypeSelection | undefined {
  let value = unwrapped(node);
  let keys: readonly string[] = [];
  const seen = new Set<FrameBinding>();
  for (;;) {
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const key = frameMemberName(value);
      if (key === undefined) return undefined;
      keys = [key, ...keys];
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) return undefined;
    const selected = selectedWith(value, keys);
    if (
      selected === undefined ||
      seen.has(selected.binding) ||
      acceptsBinding?.(value, selected.binding) === false
    )
      return undefined;
    const { binding } = selected;
    seen.add(binding);
    ({ keys } = selected);
    if (binding.type !== undefined) return { keys, type: binding.type };
    if (binding.initializer === undefined) return undefined;
    value = unwrapped(binding.initializer);
  }
}

/**
 * A name's binding and the keys that reach what is read of it, after the name: its own path, then
 * `read`. The rest of an array pattern after its first position holds the tail of what the pattern
 * takes apart, so its first index read is that many places further on.
 */
function selectedWith(name: Identifier, read: readonly string[]): FrameSelection | undefined {
  const selected = frameBindingOf(name);
  if (selected !== undefined)
    return { binding: selected.binding, keys: [...selected.keys, ...read] };
  const tail = arrayTailOf(name);
  if (tail === undefined) return undefined;
  const [first, ...later] = read;
  const index = first !== undefined && /^(?:0|[1-9]\d*)$/u.test(first) ? Number(first) : undefined;
  const moved = index === undefined ? read : [String(index + tail.from), ...later];
  return { binding: tail.selection.binding, keys: [...tail.selection.keys, ...moved] };
}

/** What an array pattern's rest after its first position takes the tail of, and where it starts. */
function arrayTailOf(
  name: Identifier,
): { readonly selection: FrameSelection; readonly from: number } | undefined {
  const binding = frameDeclarationOf(name);
  if (binding === undefined || !(isParameterDeclaration(binding) || isVariableDeclaration(binding)))
    return undefined;
  const element = bindingIdentifiers(binding.name).find(
    (bound) => bound.text === name.text,
  )?.parent;
  if (
    element === undefined ||
    !isBindingElement(element) ||
    element.dotDotDotToken === undefined ||
    !isArrayBindingPattern(element.parent)
  )
    return undefined;
  const from = element.parent.elements.indexOf(element);
  const owner = element.parent.parent;
  let selection: FrameSelection | undefined;
  if (isBindingElement(owner)) selection = elementSelection(owner);
  else if (isParameterDeclaration(owner) || isVariableDeclaration(owner))
    selection = { binding: owner, keys: [] };
  if (selection === undefined || from === 0) return undefined;
  return { from, selection };
}

/** A constant key follows only const variables, with parameter and block shadows left intact. */
export function constantKey(node: Expression): string | undefined {
  if (RESOLVING_KEYS.has(node)) return undefined;
  RESOLVING_KEYS.add(node);
  try {
    return resolvedKey(node);
  } finally {
    RESOLVING_KEYS.delete(node);
  }
}

/** A key's constant syntax, with re-entry through computed binding patterns cut above. */
function resolvedKey(node: Expression): string | undefined {
  const value = constantValue(node, (name) => {
    const selected = frameBindingOf(name);
    if (selected === undefined) return;
    if (selected.keys.length > 0) return;
    const { binding } = selected;
    if (!isVariableDeclaration(binding) || !isVariableDeclarationList(binding.parent)) return;
    const statement = binding.parent.parent;
    return isVariableStatement(statement) &&
      /^const\s/u.test(binding.parent.getText(binding.getSourceFile()))
      ? binding.initializer
      : undefined;
  });
  return value === undefined ? undefined : String(value);
}

/** A scope's direct written binding, with parameters checked where their function is reached. */
function localBinding(node: Node, within: Node, name: string): FrameDeclaration | null | undefined {
  const loop = loopBinding(node, name);
  if (loop !== undefined) return loop;
  if (isEnumDeclaration(node) && hasEnumMember(node, name)) return null;
  if (
    isCatchClause(node) &&
    node.variableDeclaration !== undefined &&
    bindingIdentifiers(node.variableDeclaration.name).some((bound) => bound.text === name)
  )
    return node.variableDeclaration;
  const binding = statementBinding(node, name);
  if (binding !== undefined) return binding;
  const parameters = isSignatureDeclaration(node) ? node.parameters : undefined;
  const declared =
    parameters?.find((parameter) =>
      bindingIdentifiers(parameter.name).some((bound) => bound.text === name),
    ) ?? hoistedBinding(node, within, name);
  if (declared !== undefined) return declared;
  if (isModuleDeclaration(node) && exportedElsewhere(node, within, name) !== undefined) {
    return null;
  }
  return (isFunctionExpression(node) || isClassExpression(node)) && node.name?.text === name
    ? null
    : undefined;
}

/**
 * A function, static block or source file owns its nested vars; nested functions and classes do
 * not, and a namespace's are its own; nor does a `declare var` of a namespace's body bind a value.
 * Each scope's are gathered once (`HOISTED`), for every name looked up in it.
 */
export function hoistedBinding(node: Node, within: Node, name: string): FrameBinding | undefined {
  let root: Node;
  if (isSourceFile(node)) root = node;
  else if ('body' in node && node.body === within) root = within;
  else return undefined;
  let declarations = HOISTED.get(root);
  if (declarations === undefined) {
    declarations = hoistedIn(isSourceFile(root) ? root.statements : [root]).filter(
      (declaration) => !ownedByNamespace(declaration, root) && !erasedVar(declaration),
    );
    HOISTED.set(root, declarations);
  }
  return declarations.find((declaration) =>
    bindingIdentifiers(declaration.name).some((bound) => bound.text === name),
  );
}

/** Whether the var is of a `declare` statement of a body that exports none of it. */
function erasedVar(declaration: VariableDeclaration): boolean {
  const statement = declaration.parent.parent;
  return isVariableStatement(statement) && erased(statement);
}

/** Whether a namespace within `root` holds the var: a namespace's own vars are those of its body. */
function ownedByNamespace(declaration: VariableDeclaration, root: Node): boolean {
  for (let at = declaration.parent; at !== root; at = at.parent) {
    if (isModuleDeclaration(at)) return true;
  }
  return false;
}

/** A block-scoped loop header binding shadows outer names throughout its body. */
function loopBinding(node: Node, name: string): FrameBinding | undefined {
  if (!isForStatement(node) && !isForOfStatement(node) && !isForInStatement(node)) return undefined;
  const list = node.initializer;
  return list !== undefined && isVariableDeclarationList(list) && isBlockScoped(list)
    ? list.declarations.find((declaration) =>
        bindingIdentifiers(declaration.name).some((bound) => bound.text === name),
      )
    : undefined;
}

/**
 * The variable a block declares, with named functions and classes stopping outer lookup: the first
 * of its statements to declare the name, or `null` where an enum, a namespace or an import alias
 * does, which stops it with no declaration to answer. Each block's are gathered once (`DECLARED`),
 * for every name looked up in it.
 */
function statementBinding(node: Node, name: string): FrameDeclaration | null | undefined {
  let declared = DECLARED.get(node);
  if (declared === undefined) {
    declared = declaredBy(statementsOf(node) ?? []);
    DECLARED.set(node, declared);
  }
  return declared.get(name);
}

/**
 * The functions, classes and block-scoped variables statements declare, the first of each name; and
 * `null` for each name an enum, a namespace or an import alias gives a value (`valueName`), whose
 * declaration no caller follows, but which an outer binding of the name does not reach.
 */
function declaredBy(
  statements: readonly Statement[],
): ReadonlyMap<string, FrameDeclaration | null> {
  const declared = new Map<string, FrameDeclaration | null>();
  for (const statement of statements) {
    for (const [name, declaration] of declarationsOf(statement)) {
      if (!declared.has(name)) declared.set(name, declaration);
    }
  }
  return declared;
}

/** What one statement of a block declares, by name; a `declare` its body does not export, none. */
function declarationsOf(
  statement: Statement,
): readonly (readonly [string, FrameDeclaration | null])[] {
  if (erased(statement)) return [];
  if (isFunctionDeclaration(statement) || isClassDeclaration(statement)) {
    return statement.name === undefined ? [] : [[statement.name.text, statement]];
  }
  const opaque = valueName(statement);
  if (opaque !== undefined) return [[opaque, null]];
  if (!isVariableStatement(statement) || !isBlockScoped(statement.declarationList)) return [];
  return statement.declarationList.declarations.flatMap((declaration) => {
    return bindingIdentifiers(declaration.name).map(
      (bound): readonly [string, FrameDeclaration] => [bound.text, declaration],
    );
  });
}

/** A declaration's binding path for one of the identifiers it binds. */
function selectedBinding(binding: FrameBinding, name: string): FrameSelection | undefined {
  if (isIdentifier(binding.name)) return { binding, keys: [] };
  const identifier = bindingIdentifiers(binding.name).find((bound) => bound.text === name);
  return identifier !== undefined && isBindingElement(identifier.parent)
    ? elementSelection(identifier.parent)
    : undefined;
}

/**
 * The literal object and tuple keys from a binding's declared whole to one selected field. A rest
 * element holds copies of the members of the pattern it stands in, so it selects that pattern itself:
 * a member read through it is a member read of what the pattern takes apart, whatever the rest was
 * left to hold, as an error kept among them is one still. An array's rest after the first position
 * holds its elements at shifted indexes, which a path of keys does not say, so it selects nothing.
 */
function elementSelection(element: BindingElement): FrameSelection | undefined {
  const keys: string[] = [];
  let each = element;
  for (;;) {
    const pattern = each.parent;
    const key = elementKey(each, pattern);
    if (key === undefined) return undefined;
    if (key !== null) keys.unshift(key);
    const owner = pattern.parent;
    if (isParameterDeclaration(owner) || isVariableDeclaration(owner))
      return { binding: owner, keys };
    if (!isBindingElement(owner)) return undefined;
    each = owner;
  }
}

/** The key a binding element reads from its pattern: `null` for a rest, `undefined` if unreadable. */
function elementKey(
  element: BindingElement,
  pattern: BindingElement['parent'],
): string | null | undefined {
  const index = isArrayBindingPattern(pattern) ? pattern.elements.indexOf(element) : undefined;
  if (element.dotDotDotToken !== undefined)
    return index === undefined || index === 0 ? null : undefined;
  return index === undefined ? frameMemberName(element) : String(index);
}
