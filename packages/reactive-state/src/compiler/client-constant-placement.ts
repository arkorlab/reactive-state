import {
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isBindingElement,
  isBinaryExpression,
  isConditionalExpression,
  isIdentifier,
  isLiteralTypeNode,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isStringLiteral,
  isUnionTypeNode,
  isVariableStatement,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
  type TypeNode,
  type VariableDeclaration,
  type VariableStatement,
} from 'typescript/ast';

import type { Component, TopLevel } from './analyze.ts';
import { clientUses } from './native-initializer-constants.ts';
import { nativeStateCall } from './native-state.ts';
import { freeReads, isTypeOnly, readsBinding } from './scope.ts';
import { isConstant } from './statements.ts';
import { propType } from './types.ts';
import { writtenIn } from './writes.ts';

interface Scalar {
  readonly kind: 'literal';
  readonly value: string | number | boolean | null;
}

/** Keep alternatives separate from AST child properties shared by all TS nodes. */
type Outcome = Scalar | { readonly kind: 'read'; readonly source: Identifier };

function literal(value: Scalar['value']): Scalar {
  return { kind: 'literal', value };
}

const CHOICES = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);
const STRICT_EQUALITY = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
]);
const SCALAR_TYPES = new Set([
  SyntaxKind.BooleanKeyword,
  SyntaxKind.NumberKeyword,
  SyntaxKind.StringKeyword,
]);

function operand(input: Expression): Expression {
  let value = input;
  while (isParenthesizedExpression(value)) value = value.expression;
  return value;
}

type DisplayComparison = (left: string, right: string) => boolean;

/** TypeScript parses a negative numeric literal as unary minus applied to its unsigned literal. */
function negativeMagnitude(value: Node): number | undefined {
  return isPrefixUnaryExpression(value) &&
    value.operator === SyntaxKind.MinusToken &&
    isNumericLiteral(value.operand)
    ? Number(value.operand.text)
    : undefined;
}

function scalarLiteral(value: Expression): Scalar | undefined {
  if (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value)) return literal(value.text);
  if (isNumericLiteral(value)) return literal(Number(value.text));
  if (value.kind === SyntaxKind.NullKeyword) return literal(null);
  if (value.kind === SyntaxKind.FalseKeyword) return literal(false);
  if (value.kind === SyntaxKind.TrueKeyword) return literal(true);
  const magnitude = negativeMagnitude(value);
  // JSON preserves a finite negative capture, but loses the sign of zero.
  return magnitude !== undefined && magnitude > 0 && Number.isFinite(magnitude)
    ? literal(-magnitude)
    : undefined;
}

/** Two bindings can be compared only where both are already available in the client render. */
function comparable(left: Expression, right: Expression, compare?: DisplayComparison): boolean {
  if (scalarLiteral(left) !== undefined) return scalar(right, compare);
  if (scalarLiteral(right) !== undefined) return scalar(left, compare);
  return isIdentifier(left) && isIdentifier(right) && compare?.(left.text, right.text) === true;
}

/** Selections and strict comparisons preserve state identity without property reads or calls. */
function scalar(input: Expression, compare?: DisplayComparison, results?: Outcome[]): boolean {
  const original = operand(input);
  let expression = original;
  while (
    isPrefixUnaryExpression(expression) &&
    expression.operator === SyntaxKind.ExclamationToken
  ) {
    expression = operand(expression.operand);
  }
  if (original !== expression) results?.push(literal(false));
  const outcomes = original === expression ? results : undefined;
  if (isConditionalExpression(expression))
    return (
      scalar(expression.condition, compare) &&
      scalar(expression.whenTrue, compare, outcomes) &&
      scalar(expression.whenFalse, compare, outcomes)
    );
  if (isBinaryExpression(expression)) {
    const { left, operatorToken, right } = expression;
    if (STRICT_EQUALITY.has(operatorToken.kind)) {
      outcomes?.push(literal(false));
      return comparable(operand(left), operand(right), compare);
    }
    return (
      CHOICES.has(operatorToken.kind) &&
      scalar(left, compare, outcomes) &&
      scalar(right, compare, outcomes)
    );
  }
  if (isIdentifier(expression)) {
    outcomes?.push({ kind: 'read', source: expression });
    return true;
  }
  const value = scalarLiteral(expression);
  if (value === undefined) return false;
  outcomes?.push(value);
  return true;
}

interface Candidate {
  readonly binding: Identifier;
  readonly uses: readonly Identifier[];
  readonly statement: VariableStatement;
  readonly declaration: VariableDeclaration;
  readonly name: string;
  readonly dependencies: ReadonlySet<string>;
  readonly raw: ReadonlySet<string>;
}

/** Replacing an input with its truth value preserves these observations, even for untyped JS callers. */
function truthTest(node: Node): boolean {
  let at = node;
  while (isParenthesizedExpression(at.parent)) at = at.parent;
  return (
    (isConditionalExpression(at.parent) && at.parent.condition === at) ||
    (isPrefixUnaryExpression(at.parent) && at.parent.operator === SyntaxKind.ExclamationToken)
  );
}

function scalarType(type: TypeNode): boolean {
  return (
    SCALAR_TYPES.has(type.kind) ||
    (isUnionTypeNode(type) &&
      (type.types.every((member) => isLiteralTypeNode(member) && isStringLiteral(member.literal)) ||
        type.types.every((member) => {
          return (
            isLiteralTypeNode(member) &&
            (isNumericLiteral(member.literal) || negativeMagnitude(member.literal) !== undefined)
          );
        })))
  );
}

function candidate(
  statement: Statement,
  sourceFile: SourceFile,
  compare?: DisplayComparison,
  results?: Outcome[],
): Candidate | undefined {
  if (
    !isVariableStatement(statement) ||
    !isConstant(statement) ||
    statement.modifiers !== undefined
  )
    return undefined;
  const [declaration, ...rest] = statement.declarationList.declarations;
  if (
    rest.length > 0 ||
    declaration?.initializer === undefined ||
    !isIdentifier(declaration.name) ||
    (declaration.type !== undefined && !scalarType(declaration.type)) ||
    !scalar(declaration.initializer, compare, results) ||
    /@ts-(?:expect-error|ignore)/u.test(statement.getFullText(sourceFile))
  )
    return undefined;
  const dependencies = new Set<string>();
  const raw = new Set<string>();
  const uses = freeReads(declaration.initializer);
  for (const read of uses) {
    dependencies.add(read.text);
    if (!truthTest(read)) raw.add(read.text);
  }
  return {
    binding: declaration.name,
    uses,
    statement,
    declaration,
    name: declaration.name.text,
    dependencies,
    raw,
  };
}

interface DisplayScalar extends Pick<Candidate, 'binding' | 'uses' | 'statement'> {
  readonly values: readonly Outcome[];
}

/**
 * The same closed scalar proof in the opposite direction. Report only possible results, not
 * values used in a test, so a view can bound the bytes of the value rendered as a JSX child.
 * A comparison or negation contributes the wider boolean representation.
 */
export function displayScalar(
  statement: Statement,
  component: Component,
): DisplayScalar | undefined {
  const values: Outcome[] = [];
  const entry = candidate(statement, component.sourceFile, undefined, values);
  return entry && { binding: entry.binding, uses: entry.uses, statement: entry.statement, values };
}

/** Includes type queries, which must also keep their referenced binding on their original side. */
function collectReads(node: Node, into: Set<string>): void {
  if (isIdentifier(node) && readsBinding(node)) into.add(node.text);
  else
    node.forEachChild((child) => {
      collectReads(child, into);
    });
}

/** A use outside positively identified client code prevents moving the binding. */
function consumerReads(
  component: Component,
  clientOnly: (node: Node) => boolean,
  display: readonly Candidate[] = [],
  server: readonly Statement[] = [],
): { client: Set<string>; other: Set<string> } {
  const client = new Set<string>();
  const other = new Set<string>();
  const statementsOf = new Set<Statement>(display.map((each) => each.statement));
  const ends = new Map(display.map((each) => [each.name, each.statement.end]));
  const visit = (node: Node, inClient: boolean, free: ReadonlySet<Node>): void => {
    if (isTypeOnly(node)) {
      collectReads(node, other);
      return;
    }
    const here = inClient || clientOnly(node);
    if (isIdentifier(node) && free.has(node)) {
      const before = node.pos < (ends.get(node.text) ?? 0);
      (here && !before ? client : other).add(node.text);
    } else
      node.forEachChild((child) => {
        visit(child, here, free);
      });
  };
  for (const state of component.states) collectReads(state.statement, other);
  for (const statement of server) collectReads(statement, other);
  const statements = [
    ...component.constants,
    ...component.effects,
    ...(component.render?.statements ?? []),
  ];
  for (const statement of statements) {
    if (!statementsOf.has(statement)) visit(statement, false, new Set(freeReads(statement)));
  }
  // Classify the exact reads deferred in these scalar initializers by every use of their result.
  for (const entry of display.toReversed()) {
    const uses = client.has(entry.name) && !other.has(entry.name) ? client : other;
    for (const dependency of entry.dependencies) uses.add(dependency);
  }
  return { client, other };
}

/** The consecutive candidates after the last server statement whose execution may be observable. */
function suffix(component: Component): Candidate[] {
  const candidates: Candidate[] = [];
  for (const statement of component.server.toReversed()) {
    const next = candidate(statement, component.sourceFile);
    if (next === undefined) break;
    candidates.push(next);
  }
  return candidates.toReversed();
}

interface ScalarProps {
  readonly props: ReadonlySet<string>;
  readonly controls: ReadonlySet<string>;
}

/** A private prop may newly cross the boundary only as a boolean truth test. */
function scalarProps(
  component: Component,
  client: ReadonlySet<string>,
  other: ReadonlySet<string>,
): ScalarProps {
  const props = new Set<string>();
  const controls = new Set<string>();
  for (const prop of component.props) {
    if (prop.node) continue;
    const type = propType(component.propsType, prop.name, component);
    const name = prop.local.text;
    const usable = client.has(name)
      ? type === 'boolean' || type === 'number' || type === 'string'
      : type === 'boolean' && !other.has(name);
    if (usable && !writtenIn(component).has(name)) {
      props.add(name);
      if (!client.has(name)) controls.add(name);
    }
  }
  return { controls, props };
}

/** A read may depend only on a prop or an earlier, movable declaration. */
function closedTail(
  tail: readonly Candidate[],
  { controls, props }: ScalarProps,
): readonly Candidate[] {
  const eligible = new Set<string>();
  let start = 0;
  for (const [index, entry] of tail.entries()) {
    if (
      [...entry.dependencies].every(
        (name) =>
          eligible.has(name) || (props.has(name) && (!controls.has(name) || !entry.raw.has(name))),
      )
    ) {
      eligible.add(entry.name);
    } else {
      start = index + 1;
      eligible.clear();
    }
  }
  return tail.slice(start);
}

/** The value of a React state tuple is already present where later browser constants run. */
function nativeValue(declaration: VariableDeclaration): string | undefined {
  const [first] = isArrayBindingPattern(declaration.name) ? declaration.name.elements : [];
  return first !== undefined &&
    isBindingElement(first) &&
    first.name !== undefined &&
    isIdentifier(first.name) &&
    first.initializer === undefined &&
    first.dotDotDotToken === undefined
    ? first.name.text
    : undefined;
}

/** State values with their first possible read position. */
function statePositions(component: Component) {
  const values = new Map<string, number>();
  for (const state of component.states) {
    if (state.kind === 'state') values.set(state.value.text, state.statement.end);
  }
  for (const statement of component.constants) {
    for (const declaration of statement.declarationList.declarations) {
      if (nativeStateCall(declaration.initializer) === undefined) continue;
      const value = nativeValue(declaration);
      if (value !== undefined) values.set(value, statement.end);
    }
  }
  return values;
}

/**
 * Browser constants that can carry an earlier scalar to a known client use. They keep their
 * original render position. A prop is available here only under the original direct-use proof.
 */
function displayConstants(
  component: Component,
  candidates: readonly Candidate[],
  inputs: ScalarProps,
  client: ReadonlySet<string>,
): readonly Candidate[] {
  const forwarded = new Set(
    [...inputs.props].filter(
      (name) => client.has(name) && component.inferredBooleanProps?.has(name) !== true,
    ),
  );
  const ready = new Set(forwarded);
  for (const entry of candidates) ready.add(entry.name);
  const states = statePositions(component);
  const first = component.firstClient?.pos ?? Infinity;
  const display: Candidate[] = [];
  for (const statement of component.constants) {
    if (statement.pos < first) {
      // A scalar already placed in the client can feed the display even in a later field pass.
      const prior = candidate(statement, component.sourceFile);
      if (prior !== undefined) ready.add(prior.name);
      continue;
    }
    if (statement.pos === first) continue;
    const earlierState = (name: string): boolean => (states.get(name) ?? Infinity) <= statement.pos;
    const compare = (left: string, right: string): boolean => {
      return (
        (earlierState(left) && (earlierState(right) || forwarded.has(right))) ||
        (forwarded.has(left) && earlierState(right))
      );
    };
    const entry = candidate(statement, component.sourceFile, compare);
    if (
      entry === undefined ||
      [...entry.dependencies].some((name) => !ready.has(name) && !earlierState(name))
    )
      continue;
    ready.add(entry.name);
    const input = entry.declaration.initializer;
    if (input !== undefined && isIdentifier(input) && earlierState(input.text)) {
      states.set(entry.name, statement.end);
    }
    display.push(entry);
  }
  return display;
}

/** The pure client declarations a row can cross without observing application code or an unbound name. */
export function stationaryDisplayConstants(component: Component): ReadonlySet<VariableStatement> {
  const statements = new Set<VariableStatement>();
  const clientOnly = clientUses(component);
  if (component.render?.statements.every((node) => clientOnly(node)) !== true) return statements;
  const direct = consumerReads(component, clientOnly);
  const inputs = scalarProps(component, direct.client, direct.other);
  const display = displayConstants(component, [], inputs, direct.client);
  const { client, other } = consumerReads(component, clientOnly, display, component.server);
  const excluded = new Set<string>();
  for (const entry of display) {
    if (!client.has(entry.name) || other.has(entry.name)) {
      excluded.add(entry.name);
      continue;
    }
    for (const name of entry.dependencies) {
      if (excluded.has(name)) {
        excluded.add(entry.name);
        break;
      }
    }
    if (!excluded.has(entry.name)) statements.add(entry.statement);
  }
  return statements;
}

/** A moved declaration's dependencies move with it; a retained declaration keeps its inputs. */
function movedNames(
  candidates: readonly Candidate[],
  client: Set<string>,
  other: Set<string>,
): ReadonlySet<string> {
  const moved = new Set<string>();
  for (const entry of candidates.toReversed()) {
    const needed = client.has(entry.name);
    if (needed) moved.add(entry.name);
    const uses = needed ? client : other;
    for (const dependency of entry.dependencies) uses.add(dependency);
  }
  for (const name of moved) {
    if (other.has(name)) return new Set();
  }
  return moved;
}

/** Move simple scalar declarations that exclusively feed known client code, in source order. */
export function clientConstantPlacement(component: Component): Component {
  return moveClientConstants(component) ?? component;
}

interface MovedComponent extends Component {
  readonly names: Map<string, TopLevel>;
}

/** A fresh set of bindings when declarations move, ready for any further placement. */
export function moveClientConstants(component: Component): MovedComponent | undefined {
  if (!component.render || component.server.length === 0) return;
  const tail = suffix(component);
  if (tail.length === 0) return;
  // Even an event or an uncalled local function can be enclosed in an authority-rendered slot.
  const clientOnly = clientUses(component);
  if (component.render.statements.some((node) => !clientOnly(node))) return;
  const direct = consumerReads(component, clientOnly);
  const inputs = scalarProps(component, direct.client, direct.other);
  const candidates = closedTail(tail, inputs);
  if (candidates.length === 0) return;
  const display = displayConstants(component, candidates, inputs, direct.client);
  const { client, other } =
    display.length === 0 ? direct : consumerReads(component, clientOnly, display);
  const prefix = component.server.slice(0, -candidates.length);
  for (const statement of prefix) collectReads(statement, other);
  const moved = movedNames(candidates, client, other);
  if (moved.size === 0) return;
  const constants: VariableStatement[] = [];
  const server = [...prefix];
  const names = new Map(component.names);
  const inferredBooleanProps = new Set<string>();
  for (const name of inputs.controls) {
    if (client.has(name)) inferredBooleanProps.add(name);
  }
  for (const entry of candidates) {
    if (moved.has(entry.name)) {
      constants.push(entry.statement);
      names.set(entry.name, { declaration: entry.declaration, kind: 'constant' });
    } else server.push(entry.statement);
  }
  return {
    ...component,
    constants: [...constants, ...component.constants],
    inferredBooleanProps,
    names,
    server,
  };
}
