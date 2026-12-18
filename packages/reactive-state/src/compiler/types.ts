import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isBindingElement,
  isCallExpression,
  isElementAccessExpression,
  isFunctionTypeNode,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertySignatureDeclaration,
  isQualifiedName,
  isStringLiteral,
  isTypeLiteralNode,
  isTypeQueryNode,
  isTypeReferenceNode,
  type Node,
  type PropertySignatureDeclaration,
  type SourceFile,
  SyntaxKind,
  type TypeLiteralNode,
  type TypeNode,
  type VariableDeclaration,
} from 'typescript/ast';

import type { TopLevel } from './analyze.ts';
import { unwrapExpression } from './bounded.ts';
import { inferredCaptureType } from './inferred-capture-type.ts';
import { nativeStateCall } from './native-state.ts';
import { bindingIdentifiers } from './scope.ts';
import { literal, textOf } from './splice.ts';
import type { StateDeclaration } from './statements.ts';

/**
 * The types the authority's program writes for what an update reads — the state's value, what the
 * call captured — read off the source alone: an annotation, the type a literal starts a state with,
 * or the program's own `States`. A type the source names by an import is written as an import type,
 * `import("@/navigation").TodoFilter`, so that it means the same in any program that writes it.
 */

/** What a type is written against: the file it is in, and the names that file declares. */
export interface TypeScope {
  readonly sourceFile: SourceFile;
  readonly names: ReadonlyMap<string, TopLevel>;
  /** The type parameters in scope — a generic hook's — which no program has a name for. */
  readonly local?: ReadonlySet<string>;
}

/**
 * The type TypeScript infers for a state started from a literal — `number` of `1`, as `useState(1)`
 * widens it — or none for anything else.
 */
function literalType(expression: Expression): string | undefined {
  let node = expression;
  while (isParenthesizedExpression(node)) {
    node = node.expression;
  }
  if (
    isNumericLiteral(node) ||
    (isPrefixUnaryExpression(node) &&
      (node.operator === SyntaxKind.MinusToken || node.operator === SyntaxKind.PlusToken) &&
      isNumericLiteral(node.operand))
  ) {
    return 'number';
  }
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return 'string';
  }
  return node.kind === SyntaxKind.TrueKeyword || node.kind === SyntaxKind.FalseKeyword
    ? 'boolean'
    : undefined;
}

/**
 * `type` as a program elsewhere writes it: each name the file imports as `import("…").name`. None
 * where it names a type the file declares itself, a type parameter, or a value's (`typeof`), which
 * have no such name.
 */
export function rewrittenType(type: TypeNode, scope: TypeScope): string | undefined {
  const { local, names, sourceFile } = scope;
  const found = { representable: true };
  const text = textOf(type, sourceFile, (node) => {
    if (isTypeQueryNode(node)) {
      found.representable = false;
      return;
    }
    if (!isTypeReferenceNode(node)) {
      return;
    }
    let leftmost: Node = node.typeName;
    while (isQualifiedName(leftmost)) {
      leftmost = leftmost.left;
    }
    if (isIdentifier(leftmost) && local?.has(leftmost.text) === true) {
      found.representable = false;
      return;
    }
    const entry = isIdentifier(leftmost) ? names.get(leftmost.text) : undefined;
    if (entry === undefined) {
      return;
    }
    if (entry.kind !== 'import') {
      found.representable = false;
      return;
    }
    const { binding } = entry;
    const from = `import(${binding.module.written})`;
    const head = binding.form === 'namespace' ? from : `${from}.${binding.exported}`;
    const qualified = node.typeName.getText(sourceFile).slice(leftmost.getText(sourceFile).length);
    // `Box<TodoFilter>`: what it is given, written as a program elsewhere writes it too.
    const given = (node.typeArguments ?? []).map((each) => rewrittenType(each, scope));
    if (given.includes(undefined)) {
      found.representable = false;
      return;
    }
    return node.typeArguments === undefined
      ? `${head}${qualified}`
      : `${head}${qualified}<${given.join(', ')}>`;
  });
  return found.representable ? text : undefined;
}

/**
 * The type of the prop `name`, as the component's annotation of its props says: the member's type
 * of a type literal — with `undefined` where it is optional — or the annotation's own, indexed.
 */
export function propType(
  annotation: TypeNode | undefined,
  name: string,
  scope: TypeScope,
): string | undefined {
  if (annotation === undefined) {
    return undefined;
  }
  if (isTypeLiteralNode(annotation)) {
    const member = propMember(annotation, name);
    if (member === undefined) {
      return undefined;
    }
    const type = member.type === undefined ? undefined : rewrittenType(member.type, scope);
    const optional = member.postfixToken?.kind === SyntaxKind.QuestionToken;
    return type === undefined || !optional ? type : `${type} | undefined`;
  }
  const whole = rewrittenType(annotation, scope);
  return whole === undefined ? undefined : `(${whole})[${literal(name)}]`;
}

/** The member of the type literal of a component's props that types the prop `name`. */
function propMember(
  annotation: TypeLiteralNode,
  name: string,
): PropertySignatureDeclaration | undefined {
  const member = annotation.members.find((each) => {
    return (
      isPropertySignatureDeclaration(each) &&
      (isIdentifier(each.name) || isStringLiteral(each.name)) &&
      each.name.text === name
    );
  });
  return member !== undefined && isPropertySignatureDeclaration(member) ? member : undefined;
}

/** The type of the value a React state call returns at index zero. */
export function nativeValueType(
  call: CallExpression,
  scope: TypeScope,
  binding: Identifier | CallExpression = call,
): string | undefined {
  const [argument] = call.typeArguments ?? [];
  const [initial] = call.arguments;
  if (argument === undefined) {
    return (
      (initial === undefined ? undefined : literalType(initial)) ?? inferredCaptureType(binding)
    );
  }
  if (isFunctionTypeNode(argument)) {
    return undefined;
  }
  // A zero-argument useState<T>() can send its value after the handler narrows it to T.
  // The generated client checks that every capture can cross as JSON.
  return rewrittenType(argument, scope) ?? inferredCaptureType(binding);
}

/** The React call a top-level constant holds, including another name for its tuple. */
function tupleCall(
  initializer: Expression | undefined,
  scope: TypeScope,
): CallExpression | undefined {
  let expression = initializer;
  const seen = new Set<string>();
  while (expression !== undefined) {
    const source = unwrapExpression(expression);
    if (!isIdentifier(source) || seen.has(source.text)) break;
    seen.add(source.text);
    const entry = scope.names.get(source.text);
    if (entry?.kind !== 'constant' || !isIdentifier(entry.declaration.name)) return undefined;
    expression = entry.declaration.initializer;
  }
  if (expression === undefined || !isCallExpression(unwrapExpression(expression))) return undefined;
  return nativeStateCall(expression, 'members');
}

/** The type of a name bound to the first item of a native state tuple, by pattern or index. */
export function nativeCaptureType(
  source: VariableDeclaration,
  binding: string,
  scope: TypeScope,
): string | undefined {
  // A hook can return its draft under another name, including one it got from a nested hook.
  let declaration = source;
  let name = binding;
  const seen = new Set<string>();
  while (
    isIdentifier(declaration.name) &&
    declaration.type === undefined &&
    declaration.initializer !== undefined &&
    isIdentifier(declaration.initializer)
  ) {
    name = declaration.initializer.text;
    if (seen.has(name)) return undefined;
    seen.add(name);
    const entry = scope.names.get(name);
    if (entry?.kind === 'hooked') return entry.call.hook.items.get(entry.item)?.nativeType;
    if (entry?.kind !== 'constant') return undefined;
    declaration = entry.declaration;
  }
  return nativeBindingType(declaration, name, scope);
}

function selectsStateValue(initializer: Expression | undefined, scope: TypeScope): boolean {
  if (initializer === undefined) return false;
  const selected = unwrapExpression(initializer);
  return (
    isElementAccessExpression(selected) &&
    isNumericLiteral(selected.argumentExpression) &&
    selected.argumentExpression.text === '0' &&
    tupleCall(selected.expression, scope) !== undefined
  );
}

/** A whole binding's explicit annotation is the type the author gave its capture. */
function selectedCaptureType(
  declaration: VariableDeclaration,
  binding: Identifier,
  scope: TypeScope,
): string | undefined {
  if (isIdentifier(declaration.name) && declaration.type !== undefined) {
    return rewrittenType(declaration.type, scope);
  }
  return inferredCaptureType(binding);
}

function nativeBindingType(
  declaration: VariableDeclaration,
  name: string,
  scope: TypeScope,
): string | undefined {
  const wrapped = nativeStateCall(declaration.initializer, 'members');
  if (wrapped !== undefined && nativeStateCall(wrapped) === undefined) {
    const binding = bindingIdentifiers(declaration.name).find((item) => item.text === name);
    return binding === undefined ? undefined : selectedCaptureType(declaration, binding, scope);
  }
  if (isIdentifier(declaration.name)) {
    return selectsStateValue(declaration.initializer, scope)
      ? selectedCaptureType(declaration, declaration.name, scope)
      : undefined;
  }
  const [value] = isArrayBindingPattern(declaration.name) ? declaration.name.elements : [];
  if (
    value === undefined ||
    !isBindingElement(value) ||
    value.name === undefined ||
    !isIdentifier(value.name) ||
    value.name.text !== name ||
    value.initializer !== undefined ||
    value.dotDotDotToken !== undefined
  ) {
    return undefined;
  }
  const call = tupleCall(declaration.initializer, scope);
  if (call === undefined) return undefined;
  if (declaration.type === undefined) {
    const direct = nativeStateCall(declaration.initializer);
    return direct === undefined
      ? inferredCaptureType(value.name)
      : nativeValueType(direct, scope, value.name);
  }
  const tuple = rewrittenType(declaration.type, scope);
  return tuple === undefined ? undefined : `(${tuple})[0]`;
}

/** The type of a captured constant as its annotation, literal or React state declaration gives it. */
export function constantType(
  declaration: VariableDeclaration,
  name: string,
  scope: TypeScope,
): string | undefined {
  const native = nativeCaptureType(declaration, name, scope);
  if (native !== undefined || nativeStateCall(declaration.initializer) !== undefined) {
    return native;
  }
  if (declaration.type !== undefined) {
    // The annotation on a binding pattern describes the aggregate. The capture is one binding.
    const binding = bindingIdentifiers(declaration.name).find((each) => each.text === name);
    return binding && selectedCaptureType(declaration, binding, scope);
  }
  return declaration.initializer === undefined ? undefined : literalType(declaration.initializer);
}

/** The type of a state the browser starts: its type argument's, or the literal it starts from's. */
export function startedType(state: StateDeclaration, scope: TypeScope): string | undefined {
  const [argument] = state.call.typeArguments ?? [];
  return argument === undefined ? literalType(state.input) : rewrittenType(argument, scope);
}

/**
 * The type `declaration`, a constant's, is annotated with, as a program elsewhere writes it; none
 * where it has none, or one the program cannot name (`rewrittenType`).
 */
export function annotationOf(
  declaration: { readonly type?: TypeNode | undefined },
  scope: TypeScope,
): string | undefined {
  return declaration.type === undefined ? undefined : rewrittenType(declaration.type, scope);
}
