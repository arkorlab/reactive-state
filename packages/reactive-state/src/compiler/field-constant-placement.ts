import {
  type BindingName,
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectBindingPattern,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isStringLiteral,
  type Node,
  type PropertyAccessExpression,
  SyntaxKind,
  type VariableStatement,
} from 'typescript/ast';

import { isFieldName } from '../server/schema.ts';
import type { Component } from './analyze.ts';
import { stationaryDisplayConstants } from './client-constant-placement.ts';
import { type DatabaseExport, isDatabaseHeld } from './database-handle.ts';
import { nativeStateCall, simpleTuple } from './native-state.ts';
import { readsBinding } from './scope.ts';
import { propType } from './types.ts';
import { writtenIn } from './writes.ts';

/** A row reference of the configured database or one of its fields, named before the state it binds. */
interface Reference {
  readonly kind: 'field' | 'row';
  readonly name: Identifier;
  /** The earlier reference that this one names or selects a field of. */
  readonly from: Identifier | undefined;
}

const LITERAL_INPUTS = new Set([
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TrueKeyword,
]);

/** A native state declaration that runs no application initializer. */
function simpleNative(component: Component, statement: VariableStatement): boolean {
  const [declaration, ...others] = statement.declarationList.declarations;
  if (declaration === undefined || others.length > 0 || !simpleTuple(declaration.name))
    return false;
  const call = nativeStateCall(declaration.initializer);
  if (call === undefined) return false;
  const [input, ...extra] = call.arguments;
  if (extra.length > 0) return false;
  if (input === undefined || LITERAL_INPUTS.has(input.kind)) return true;
  if (!isIdentifier(input)) return false;
  const entry = component.names.get(input.text);
  if (entry?.kind !== 'prop' || writtenIn(component).has(input.text)) return false;
  const type = propType(component.propsType, entry.prop.name, component);
  return type === 'string' || type === 'number' || type === 'boolean';
}

/** Plain dot selection leaves no computed property or conditional call to move between renders. */
export function plainDot(expression: Expression): expression is PropertyAccessExpression {
  return (
    isPropertyAccessExpression(expression) &&
    isIdentifier(expression.name) &&
    expression.questionDotToken === undefined
  );
}

function validField(name: string): boolean {
  return name !== 'id' && isFieldName(name);
}

/** Keep the original dot selection or read a single schema field by a literal string. */
function fieldOwner(value: Expression): Expression | undefined {
  if (plainDot(value)) return value.expression;
  if (
    isElementAccessExpression(value) &&
    value.questionDotToken === undefined &&
    isStringLiteral(value.argumentExpression) &&
    validField(value.argumentExpression.text)
  )
    return value.expression;
  return undefined;
}

export function configuredHandle(
  component: Component,
  database: DatabaseExport,
  owner: Expression,
): boolean {
  if (!isIdentifier(owner)) return false;
  const entry = component.names.get(owner.text);
  if (entry?.kind !== 'import') return false;
  const { binding } = entry;
  const { target } = binding.module;
  return (
    !binding.typeOnly &&
    binding.form !== 'namespace' &&
    target.kind === 'server' &&
    target.file !== undefined &&
    isDatabaseHeld(database, { holder: target.file, name: binding.exported })
  );
}

/** Whether `node` is a prop the component never assigns: one value wherever it is read. */
function unwrittenProp(component: Component, node: Expression): boolean {
  return (
    isIdentifier(node) &&
    component.names.get(node.text)?.kind === 'prop' &&
    !writtenIn(component).has(node.text)
  );
}

/**
 * Whether `node` is an imported value, or a member of one by plain dots: a schema's table, a
 * column, an operator.
 */
function importedValue(component: Component, node: Expression): boolean {
  let owner = node;
  while (plainDot(owner)) owner = owner.expression;
  if (!isIdentifier(owner)) return false;
  const entry = component.names.get(owner.text);
  return entry?.kind === 'import' && !entry.binding.typeOnly;
}

/**
 * Whether `node` is a literal a condition of `where` may read: one a native state's input may be, a
 * bigint, or a negative number — what a predicate is handed as a value.
 */
function conditionLiteral(node: Expression): boolean {
  if (LITERAL_INPUTS.has(node.kind) || node.kind === SyntaxKind.BigIntLiteral) return true;
  return (
    isPrefixUnaryExpression(node) &&
    node.operator === SyntaxKind.MinusToken &&
    (node.operand.kind === SyntaxKind.NumericLiteral ||
      node.operand.kind === SyntaxKind.BigIntLiteral)
  );
}

/**
 * Whether a condition of `where` is made of what the placement may move past a native state:
 * literals (`conditionLiteral`), props the component never assigns, imported values, and calls of imported functions of
 * those, as `and(eq(todos.id, id), eq(todos.projectId, projectId))`. A name the body declares — a
 * constant, a state, a function of its own — is none of them.
 */
function stableCondition(component: Component, condition: Expression): boolean {
  const pending = [condition];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node)) {
      if (
        node.questionDotToken !== undefined ||
        node.typeArguments !== undefined ||
        !importedValue(component, node.expression)
      )
        return false;
      pending.push(...node.arguments);
    } else if (
      !conditionLiteral(node) &&
      !unwrittenProp(component, node) &&
      !importedValue(component, node)
    )
      return false;
  }
  return true;
}

/**
 * A field or row obtained directly from the configured server database by `where`, of a condition
 * that reads only what the authority has before the body runs (`stableCondition`).
 */
function databaseReference(
  component: Component,
  database: DatabaseExport,
  value: Expression,
): Reference['kind'] | undefined {
  const call = fieldOwner(value) ?? value;
  if (
    !isCallExpression(call) ||
    call.questionDotToken !== undefined ||
    call.typeArguments !== undefined
  )
    return undefined;
  const method = call.expression;
  if (
    !plainDot(method) ||
    !plainDot(method.expression) ||
    !configuredHandle(component, database, method.expression.expression)
  )
    return undefined;
  const [argument, ...extra] = call.arguments;
  if (
    argument === undefined ||
    extra.length > 0 ||
    method.name.text !== 'where' ||
    !stableCondition(component, argument)
  )
    return undefined;
  return call === value ? 'row' : 'field';
}

/** An alias of a reference, or a named field selected directly from an earlier row. */
function alias(
  value: Expression,
  prior: ReadonlyMap<string, Reference>,
): Pick<Reference, 'from' | 'kind'> | undefined {
  if (isIdentifier(value)) {
    const entry = prior.get(value.text);
    return entry === undefined ? undefined : { from: value, kind: entry.kind };
  }
  const owner = fieldOwner(value);
  if (owner !== undefined && isIdentifier(owner) && prior.get(owner.text)?.kind === 'row') {
    return { from: owner, kind: 'field' };
  }
  return undefined;
}

/** Bind a whole reference or select named fields of a row without evaluating a key or default. */
function referenceNames(name: BindingName, kind: Reference['kind']): readonly Identifier[] {
  if (isIdentifier(name)) return [name];
  if (kind !== 'row' || !isObjectBindingPattern(name)) return [];
  const fields: Identifier[] = [];
  for (const element of name.elements) {
    const local = element.name;
    const key = element.propertyName ?? local;
    if (
      local === undefined ||
      key === undefined ||
      !isIdentifier(local) ||
      (!isIdentifier(key) && !isStringLiteral(key)) ||
      !validField(key.text) ||
      element.initializer !== undefined ||
      element.dotDotDotToken !== undefined
    )
      return [];
    fields.push(local);
  }
  return fields;
}

/** A single declaration may bind a row, one field, or several fields of the same row. */
function recordReference(
  component: Component,
  database: DatabaseExport,
  statement: VariableStatement,
  found: Map<string, Reference>,
): boolean {
  const [declaration, ...others] = statement.declarationList.declarations;
  if (others.length > 0 || declaration?.initializer === undefined || declaration.type !== undefined)
    return false;
  const { initializer, name } = declaration;
  const linked = alias(initializer, found);
  const kind = linked?.kind ?? databaseReference(component, database, initializer);
  if (kind === undefined) return false;
  const bindings = referenceNames(name, kind);
  if (bindings.length === 0) return false;
  const bindingKind = isIdentifier(name) ? kind : 'field';
  for (const binding of bindings)
    found.set(binding.text, { from: linked?.from, kind: bindingKind, name: binding });
  return true;
}

/** Collect references in declaration order, crossing only quiet declarations that stay in the client. */
function references(
  component: Component,
  database: DatabaseExport,
  start: number,
  boundary: number,
) {
  const found = new Map<string, Reference>();
  const statements = new Set<VariableStatement>();
  let display: ReadonlySet<VariableStatement> | undefined;
  for (const statement of component.constants.slice(start)) {
    if (statement.pos >= boundary) break;
    if (recordReference(component, database, statement, found)) {
      statements.add(statement);
      continue;
    }
    if (simpleNative(component, statement)) continue;
    display ??= stationaryDisplayConstants(component);
    if (!display.has(statement)) break;
  }
  return { found, statements };
}

/** The reads of a field that become inputs of direct reactive states. */
function inputReads(component: Component, found: ReadonlyMap<string, Reference>): Identifier[] {
  const inputs: Identifier[] = [];
  for (const state of component.states) {
    if (state.kind !== 'state') continue;
    const { input } = state;
    if (isIdentifier(input) && found.get(input.text)?.kind === 'field') {
      inputs.push(input);
    } else {
      const owner = fieldOwner(input);
      if (owner !== undefined && isIdentifier(owner) && found.get(owner.text)?.kind === 'row') {
        inputs.push(owner);
      }
    }
  }
  return inputs;
}

/** Each declaration must feed a state, and every read, even inside a type, must belong to that chain. */
function onlyStateInputs(component: Component, found: ReadonlyMap<string, Reference>): boolean {
  const inputs = inputReads(component, found);
  const used = new Set(inputs.map((input) => input.text));
  const allowed = new Set<Node>(inputs);
  for (const reference of [...found.values()].toReversed()) {
    if (!used.has(reference.name.text)) return false;
    allowed.add(reference.name);
    if (reference.from !== undefined) {
      used.add(reference.from.text);
      allowed.add(reference.from);
    }
  }
  const outside = (node: Node): true | undefined => {
    if (isIdentifier(node) && found.has(node.text) && readsBinding(node) && !allowed.has(node))
      return true;
    return node.forEachChild(outside);
  };
  return outside(component.declaration) !== true;
}

/** The first declaration after simple native state calls, before any persistent state or other client work. */
function fieldStart(component: Component, boundary: number): number | undefined {
  let afterNative = false;
  for (const [index, statement] of component.constants.entries()) {
    if (statement.pos >= boundary) break;
    const native = statement.declarationList.declarations.some(
      (declaration) => nativeStateCall(declaration.initializer, 'members') !== undefined,
    );
    if (native) {
      if (!simpleNative(component, statement)) break;
      afterNative = true;
    } else if (afterNative) {
      return index;
    }
  }
  return undefined;
}

/**
 * A field reference used only to bind persistent state runs once on the authority. Its declaration
 * may follow simple native state and display declarations that stay at their original client positions.
 */
export function fieldConstantPlacement(
  component: Component,
  database: DatabaseExport | undefined,
): Component {
  const first = component.states[0];
  if (database === undefined || first === undefined) return component;
  // Moving a field past an effect would also cross its render-time dependency expressions.
  const boundary = Math.min(first.statement.pos, component.effects[0]?.pos ?? first.statement.pos);
  const start = fieldStart(component, boundary);
  if (start === undefined) return component;
  const { found, statements } = references(component, database, start, boundary);
  if (found.size === 0 || !onlyStateInputs(component, found)) return component;
  const names = new Map(component.names);
  for (const name of found.keys()) names.set(name, { kind: 'server' });
  return {
    ...component,
    constants: component.constants.filter((statement) => !statements.has(statement)),
    names,
    server: [...component.server, ...statements],
  };
}
