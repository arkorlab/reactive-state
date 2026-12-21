import {
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isComputedPropertyName,
  isExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isVariableStatement,
  type Node,
  type Statement,
  SyntaxKind,
  type VariableStatement,
} from 'typescript/ast';

import type { Component, TopLevel } from './analyze.ts';
import { unwrapExpression } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { nativeStateCall } from './native-state.ts';
import { freeReads, readsBinding } from './scope.ts';
import { isConstant } from './statements.ts';
import { writtenIn } from './writes.ts';

const TRIMMING = new Set(['trim', 'trimEnd', 'trimStart']);
const DATA_LEAVES = new Set([
  SyntaxKind.FalseKeyword,
  SyntaxKind.Identifier,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TrueKeyword,
]);
const CHOICES = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** A small initializer expression over data. The names it reads are checked separately. */
function preparesValue(expression: Expression): boolean {
  let value = unwrapExpression(expression);
  while (isPropertyAccessExpression(value)) value = unwrapExpression(value.expression);
  if (isArrayLiteralExpression(value)) return value.elements.every((item) => preparesValue(item));
  if (isObjectLiteralExpression(value)) {
    return value.properties.every((property) => {
      if (isShorthandPropertyAssignment(property))
        return property.objectAssignmentInitializer === undefined;
      return (
        isPropertyAssignment(property) &&
        !isComputedPropertyName(property.name) &&
        preparesValue(property.initializer)
      );
    });
  }
  if (isConditionalExpression(value)) {
    return [value.condition, value.whenTrue, value.whenFalse].every((part) => preparesValue(part));
  }
  if (isBinaryExpression(value)) {
    return (
      CHOICES.has(value.operatorToken.kind) &&
      preparesValue(value.left) &&
      preparesValue(value.right)
    );
  }
  if (isArrowFunction(value)) {
    return (
      value.parameters.length === 0 &&
      value.modifiers === undefined &&
      isExpression(value.body) &&
      preparesValue(value.body)
    );
  }
  if (isCallExpression(value)) {
    const callee = value.expression;
    return (
      isPropertyAccessExpression(callee) &&
      TRIMMING.has(callee.name.text) &&
      value.arguments.length === 0 &&
      preparesValue(callee.expression)
    );
  }
  return DATA_LEAVES.has(value.kind);
}

/** Whether another statement reads one of the declarations, including in a type query. */
function readsAny(
  node: Node,
  names: ReadonlyMap<string, TopLevel>,
  skip?: (node: Node) => boolean,
): boolean {
  if (skip?.(node) === true) return false;
  if (isIdentifier(node)) return names.has(node.text) && readsBinding(node);
  return node.forEachChild((child) => readsAny(child, names, skip) || undefined) === true;
}

/** A single named constant immediately used by an initializer already selected. */
function candidate(statement: Statement | undefined, needed: ReadonlySet<string>) {
  if (statement === undefined || !isVariableStatement(statement) || !isConstant(statement)) {
    return;
  }
  const [declaration, ...rest] = statement.declarationList.declarations;
  if (
    rest.length > 0 ||
    declaration?.initializer === undefined ||
    !isIdentifier(declaration.name)
  ) {
    return;
  }
  if (!needed.has(declaration.name.text) || !preparesValue(declaration.initializer)) return;
  return {
    declaration,
    name: declaration.name.text,
    reads: freeReads(declaration.initializer),
    statement,
  };
}

/** Only the native calls in a browser declaration consume their arguments on the client. */
function nativeCalls(statement: VariableStatement) {
  return statement.declarationList.declarations.flatMap((declaration) => {
    const call = nativeStateCall(declaration.initializer, 'members');
    return call === undefined ? [] : [call];
  });
}

/** The names used in the native initializer arguments of this statement. */
function initializerReads(first: VariableStatement): Set<string> {
  const needed = new Set<string>();
  for (const call of nativeCalls(first)) {
    for (const argument of call.arguments) {
      for (const read of freeReads(argument)) needed.add(read.text);
    }
  }
  return needed;
}

/** Effect statements, native calls, handlers and a return with no reactive child or node prop belong to the Client Component. */
export function clientUses(component: Component): (node: Node) => boolean {
  const browserOnly = browserOnlyIn(component.sourceFile);
  const render = component.render?.statements ?? [];
  // Effect dependencies run during the client render even though only setup is browser-only.
  const client = new Set<Node>(component.constants.flatMap((statement) => nativeCalls(statement)));
  for (const effect of component.effects) client.add(effect);
  const hasSlot = render.some((statement) => {
    return freeReads(statement).some((read) => {
      const entry = component.names.get(read.text);
      return (
        entry?.kind === 'node' ||
        (entry?.kind === 'import' && entry.binding.module.target.kind === 'component')
      );
    });
  });
  if (!hasSlot) for (const statement of render) client.add(statement);
  return (node) => client.has(node) || browserOnly(node);
}

/**
 * A contiguous run immediately preparing the first native state's argument belongs to its client
 * render if it needs only ordinary props or literals. Keep each declaration in source order so an
 * eager initializer still runs per render and React still receives a lazy initializer as a function.
 */
export function withNativeInitializers(component: Component, first: VariableStatement): Component {
  const needed = initializerReads(first);
  const moved = new Map<string, TopLevel>();
  const dependencies = new Set<string>();
  const statements: VariableStatement[] = [];
  for (let index = component.server.length - 1; index >= 0; index--) {
    const next = candidate(component.server[index], needed);
    if (next === undefined) break;
    const { declaration, name, reads, statement } = next;
    dependencies.delete(name);
    for (const read of reads) {
      needed.add(read.text);
      dependencies.add(read.text);
    }
    moved.set(name, { declaration, kind: 'constant' });
    statements.push(statement);
  }
  if (statements.length === 0) return component;

  // Only the moved declarations' own dependencies must be page data. The hook's argument can
  // contain any expression already allowed on the client, such as a call of an imported helper.
  const written = writtenIn(component);
  for (const name of dependencies) {
    if (component.names.get(name)?.kind !== 'prop' || written.has(name)) return component;
  }
  const server = component.server.slice(0, -statements.length);
  // What follows the first state, by its own place: a directive of the body is of neither part.
  const body: readonly Statement[] = component.declaration.body?.statements ?? [];
  const after = body.slice(body.indexOf(first) + 1);
  const clientOnly = clientUses(component);
  if (
    server.some((node) => readsAny(node, moved)) ||
    after.some((node) => readsAny(node, moved, clientOnly))
  ) {
    return component;
  }
  const names = new Map(component.names);
  for (const [name, entry] of moved) names.set(name, entry);
  return {
    ...component,
    constants: [...statements.toReversed(), ...component.constants],
    names,
    server,
  };
}
