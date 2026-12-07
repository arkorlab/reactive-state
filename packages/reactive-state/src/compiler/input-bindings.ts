import {
  type BinaryExpression,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isIdentifier,
  isShorthandPropertyAssignment,
  isSignatureDeclaration,
  isSourceFile,
  isVoidExpression,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { canRepeat, loopBody } from './framed-writes.ts';
import { declarationOf } from './framed.ts';
import { metadataInitializer } from './input-callees.ts';
import { mayReassignParameter } from './input-parameter-changes.ts';
import {
  assignmentProjection,
  type BindingProjection,
  bindingProjection,
  type LiteralSelection,
  selected,
  stableRestMember,
  UNKNOWN_SELECTION,
} from './input-selections.ts';
import { targetsOf } from './kept.ts';
import { constantValue } from './numbers.ts';
import { bindingIdentifiers } from './scope.ts';
import { includesApplication } from './written-evaluation.ts';
import { writtenBy } from './written.ts';

export { selected } from './input-selections.ts';

/** Actual constructor/trap arguments and their binding projections at a source read. */

/** A native value of unknown origin occupies its argument slot and may be undefined. */
export type MetadataArgument = Expression | 'unknown' | undefined;

export interface MetadataSource {
  readonly value: Expression;
  readonly bindings: ReadonlyMap<ParameterDeclaration, MetadataArgument>;
}

export interface PresentParameterArray {
  readonly entries: readonly MetadataArgument[];
  readonly raw?: readonly Expression[];
}

interface DefinedState {
  readonly bindings: MetadataSource['bindings'];
  readonly cache: Map<Expression, boolean>;
  readonly cuts: { count: number };
  readonly seen: ReadonlySet<Expression>;
}

const PRESENT_ARRAYS = new WeakMap<
  MetadataSource['bindings'],
  ReadonlyMap<ParameterDeclaration, PresentParameterArray>
>();

const DEFINED_PROOFS = new WeakMap<MetadataSource['bindings'], Map<Expression, boolean>>();

const DEFINING = new Set<Identifier>();
const SELECTING_ARGUMENTS = new Set<Identifier>();

const DEFINED_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrayLiteralExpression,
  SyntaxKind.ArrowFunction,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.ClassExpression,
  SyntaxKind.DeleteExpression,
  SyntaxKind.FalseKeyword,
  SyntaxKind.FunctionExpression,
  SyntaxKind.NewExpression,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.ObjectLiteralExpression,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
  SyntaxKind.TypeOfExpression,
]);

/** Present rest or template-string parameter entries associated with a call's binding map. */
export function presentParameterArray(
  bindings: MetadataSource['bindings'],
  parameter: ParameterDeclaration,
): PresentParameterArray | undefined {
  return PRESENT_ARRAYS.get(bindings)?.get(parameter);
}

/** Records the present rest or template-string arrays created for a call's binding map. */
export function recordParameterArrays(
  bindings: MetadataSource['bindings'],
  arrays: ReadonlyMap<ParameterDeclaration, PresentParameterArray>,
): void {
  PRESENT_ARRAYS.set(bindings, arrays);
}

/**
 * A function's parameters as a call binds them: a leading `this` declaration, which TypeScript
 * erases, aside.
 */
export function metadataParameters(node: {
  readonly parameters: readonly ParameterDeclaration[];
}): readonly ParameterDeclaration[] {
  return node.parameters.filter(
    (parameter) => !isIdentifier(parameter.name) || parameter.name.text !== 'this',
  );
}

/** Actual arguments, including defaults and the fresh array a rest parameter constructs. */
export function metadataArguments(
  fn: { readonly parameters: readonly ParameterDeclaration[] },
  given: readonly MetadataArgument[],
  outer: MetadataSource['bindings'],
): MetadataSource['bindings'] {
  const bindings = new Map(outer);
  const arrays = new Map(PRESENT_ARRAYS.get(outer));
  const parameters = metadataParameters(fn);
  for (const [index, parameter] of parameters.entries()) {
    if (parameter.dotDotDotToken !== undefined) {
      bindings.set(parameter, undefined);
      arrays.set(parameter, { entries: given.slice(index) });
      continue;
    }
    const argument = given[index];
    arrays.delete(parameter);
    const omitted = argument !== 'unknown' && omittedArgument(argument, outer);
    bindings.set(parameter, omitted ? parameter.initializer : argument);
  }
  recordParameterArrays(bindings, arrays);
  return bindings;
}

/** Whether an expression is source-proven not to evaluate to undefined, memoized per binding map. */
export function definedArgument(
  argument: Expression | undefined,
  bindings: MetadataSource['bindings'],
  seen: ReadonlySet<Expression> = new Set(),
): boolean {
  const cache = definedCache(bindings);
  return definedWithState(argument, { bindings, cache, cuts: { count: 0 }, seen });
}

/** Looks up or initializes the completed defined-argument proof table for `bindings`. */
function definedCache(bindings: MetadataSource['bindings']): Map<Expression, boolean> {
  let cache = DEFINED_PROOFS.get(bindings);
  if (cache === undefined) {
    cache = new Map();
    DEFINED_PROOFS.set(bindings, cache);
  }
  return cache;
}

/** Evaluates `definedArgument` while reusing cycle-free subproofs within `state.cache`. */
function definedWithState(argument: Expression | undefined, state: DefinedState): boolean {
  if (argument === undefined) {
    return false;
  }
  const value = unwrapped(argument);
  if (state.seen.has(value)) {
    state.cuts.count += 1;
    return false;
  }
  const cached = state.cache.get(value);
  if (cached !== undefined) {
    return cached;
  }
  const cutsBefore = state.cuts.count;
  const following: DefinedState = { ...state, seen: new Set([...state.seen, value]) };
  const result = evaluateDefined(value, following);
  if (state.cuts.count === cutsBefore) {
    state.cache.set(value, result);
  }
  return result;
}

/** Computes whether an unwrapped expression is proven defined without consulting `state.cache`. */
function evaluateDefined(value: Expression, state: DefinedState): boolean {
  if (omittedArgument(value, state.bindings)) {
    return false;
  }
  if (isIdentifier(value)) {
    return definedIdentifier(value, state);
  }
  if (isConditionalExpression(value)) {
    return definedWithState(value.whenTrue, state) && definedWithState(value.whenFalse, state);
  }
  return DEFINED_KINDS.has(value.kind) || constantValue(value, metadataInitializer) !== undefined;
}

/** Whether a constant or bound parameter identifier is proven non-undefined at its read. */
function definedIdentifier(name: Identifier, state: DefinedState): boolean {
  if (DEFINING.has(name)) {
    state.cuts.count += 1;
    return false;
  }
  DEFINING.add(name);
  try {
    const parameter = parameterSources(name, { bindings: state.bindings, value: name });
    if (parameter !== undefined) {
      if (parameter.present === true) {
        return true;
      }
      const only = parameter.sources?.length === 1 ? parameter.sources[0]?.value : undefined;
      return only !== undefined && definedWithState(only, state);
    }
    return definedWithState(metadataInitializer(name), state);
  } finally {
    DEFINING.delete(name);
  }
}

/** Whether an argument selects the default, including source-proven undefined aliases. */
export function omittedArgument(
  argument: Expression | undefined,
  bindings: MetadataSource['bindings'],
): boolean {
  const seen = new Set<Expression>();
  let value = argument;
  while (value !== undefined) {
    value = unwrapped(value);
    if (seen.has(value)) {
      return false;
    }
    seen.add(value);
    if (isVoidExpression(value) || globalPathOf(value)?.join('.') === 'undefined') {
      return true;
    }
    if (!isIdentifier(value)) {
      return false;
    }
    const actual = argumentSource(value, bindings);
    if (actual.unknown) {
      return false;
    }
    value = actual.value;
  }
  return true;
}

/** A parameter's actual argument or a constant alias, without treating an unknown read as absent. */
function argumentSource(name: Identifier, bindings: MetadataSource['bindings']): LiteralSelection {
  const parameter = parameterOf(name);
  if (parameter !== undefined && bindings.has(parameter)) {
    return parameterArgument(name, bindings);
  }
  const value = metadataInitializer(name);
  return value === undefined ? UNKNOWN_SELECTION : { unknown: false, value };
}

/** Resolve the parameter at this read, including its projection and any preceding assignment. */
function parameterArgument(
  name: Identifier,
  bindings: MetadataSource['bindings'],
): LiteralSelection {
  if (SELECTING_ARGUMENTS.has(name)) return UNKNOWN_SELECTION;
  SELECTING_ARGUMENTS.add(name);
  try {
    const result = parameterSources(name, { value: name, bindings });
    if (result?.sources === undefined || result.present === true) return UNKNOWN_SELECTION;
    return { unknown: false, value: result.sources[0]?.value };
  } finally {
    SELECTING_ARGUMENTS.delete(name);
  }
}

/** A lexical parameter, including one whose binding is a pattern rather than a name. */
function parameterOf(name: Identifier): ParameterDeclaration | undefined {
  if (declarationOf(name) !== undefined) {
    return undefined;
  }
  for (let at: Node = name.parent; !isSourceFile(at); at = at.parent) {
    if (!isSignatureDeclaration(at)) {
      continue;
    }
    const found = at.parameters.find((parameter) =>
      bindingIdentifiers(parameter.name).some((bound) => bound.text === name.text),
    );
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** A parameter read's actual value; an absent entry is a non-parameter. */
export function parameterSources(
  name: Identifier,
  source: MetadataSource,
):
  | { readonly present?: boolean; readonly sources: readonly MetadataSource[] | undefined }
  | undefined {
  const parameter = parameterOf(name);
  if (parameter === undefined || !source.bindings.has(parameter)) {
    return undefined;
  }
  const rebound = reassigned(name, parameter);
  if (rebound.unknown) {
    return { sources: undefined };
  }
  if (rebound.fresh === true) {
    return { present: true, sources: [] };
  }
  if (rebound.assigned === true && rebound.value === undefined) {
    return { sources: [] };
  }
  if (rebound.value !== undefined) {
    return { sources: [{ ...source, value: rebound.value }] };
  }
  return boundParameterSources(name, parameter, source);
}

/** A parameter's own fresh container or projected argument sources before any reassignment. */
export function boundParameterSources(
  name: Identifier,
  parameter: ParameterDeclaration,
  source: MetadataSource,
  selectMember: typeof selected = selected,
): { readonly present?: boolean; readonly sources: readonly MetadataSource[] | undefined } {
  const array = presentParameterArray(source.bindings, parameter);
  if (
    (array !== undefined || parameter.dotDotDotToken !== undefined) &&
    isIdentifier(parameter.name)
  )
    return { present: true, sources: [] };
  const projection = bindingProjection(parameter.name, name.text, []);
  if (projection?.fresh === true) {
    return { present: true, sources: [] };
  }
  if (projection === undefined || (array === undefined && parameter.dotDotDotToken !== undefined)) {
    return { sources: undefined };
  }
  if (array !== undefined && projection.steps.length === 1 && projection.steps[0]?.key === 'length')
    return { present: true, sources: [] };
  return { sources: projectedSources(projection, source, parameter, { array, selectMember }) };
}

/**
 * A binding's literal projections and defaults after its actual argument has been selected. A member
 * of a saved holder is read from its initializer only while nothing replaced it before the call, for
 * an entry of a rest array and for the argument of a parameter that is taken apart alike.
 */
function projectedSources(
  projection: BindingProjection,
  source: MetadataSource,
  parameter: ParameterDeclaration,
  {
    array,
    selectMember,
  }: { readonly array: PresentParameterArray | undefined; readonly selectMember: typeof selected },
): readonly MetadataSource[] | undefined {
  let value = parameterValue(parameter, source);
  let actual = argumentOf(array, value);
  for (const [index, step] of projection.steps.entries()) {
    if (value.unknown || (actual !== undefined && !stableRestMember(value.value, actual)))
      return undefined;
    if (index === 0 && array !== undefined) {
      value = selectedArrayEntry(array, step.key);
      actual = value.value ?? source.value;
    } else value = selectMember(value.value, step.key);
    if (value.unknown || step.fallback === undefined) continue;
    if (omittedArgument(value.value, source.bindings)) {
      value = { unknown: false, value: step.fallback };
    } else if (!definedArgument(value.value, source.bindings)) {
      return undefined;
    }
  }
  if (value.unknown) {
    return undefined;
  }
  return value.value === undefined ? [] : [{ ...source, value: value.value }];
}

/** The argument whose members a projection selects, unless a rest array supplies entries instead. */
function argumentOf(
  array: PresentParameterArray | undefined,
  { value }: LiteralSelection,
): Expression | undefined {
  return array === undefined ? value : undefined;
}

/** A supplied argument may remain unknown on its own or through its possible default. */
function parameterValue(parameter: ParameterDeclaration, source: MetadataSource): LiteralSelection {
  const argument = source.bindings.get(parameter);
  if (argument === 'unknown') return UNKNOWN_SELECTION;
  if (
    parameter.initializer !== undefined &&
    argument !== parameter.initializer &&
    !definedArgument(argument, source.bindings)
  ) {
    return UNKNOWN_SELECTION;
  }
  return { unknown: false, value: argument };
}

/** Select a positional argument from the array supplied to a destructured rest parameter. */
function selectedArrayEntry(
  { entries: items }: PresentParameterArray,
  key: string | undefined,
): LiteralSelection {
  const offset = Number(key);
  if (!Number.isSafeInteger(offset) || offset < 0 || String(offset) !== key)
    return UNKNOWN_SELECTION;
  const value = items[offset];
  return value === 'unknown' ? UNKNOWN_SELECTION : { unknown: false, value };
}

/**
 * An unconditional preceding assignment, unless later branches or calls can change the binding, or
 * a loop around the read comes round to it again after code that may change it.
 */
function reassigned(name: Identifier, parameter: ParameterDeclaration): LiteralSelection {
  let at: Node = name;
  while (at !== parameter.parent && !isSourceFile(at)) {
    if (
      repeatsRead(at, name)
        ? mayReassignParameter(at, parameter, name.text, parameterOf)
        : reassignedBeforeBody(at, name, parameter)
    ) {
      return UNKNOWN_SELECTION;
    }
    if (isBlock(at.parent)) {
      const previous = previousAssignment(at, name.text, parameter);
      if (previous.unknown || previous.value !== undefined || previous.assigned === true) {
        return previous;
      }
    }
    at = at.parent;
  }
  return { unknown: false, value: undefined };
}

/**
 * A loop's next pass comes round to a read in its body, condition or update, but not to one in a
 * part that runs once, and no loop that cannot repeat has a next pass.
 */
function repeatsRead(loop: Node, read: Node): boolean {
  if (loopBody(loop) === undefined || !canRepeat(loop)) return false;
  const once = isForStatement(loop) ? loop.initializer : iteratedExpression(loop);
  return once === undefined || read.pos < once.pos || read.end > once.end;
}

/**
 * Whether what a loop that cannot repeat still runs before a read in its body rebinds the
 * parameter: a `for…of` evaluates its iterable and assigns its target on the first pass, before the
 * body does. A target with a default or a computed key may run code, and which one depends on the
 * element, so it is checked whole; any other target is read only for the names it assigns.
 */
function reassignedBeforeBody(
  loop: Node,
  read: Identifier,
  parameter: ParameterDeclaration,
): boolean {
  if (!isForOfStatement(loop) || read.pos < loop.statement.pos || read.end > loop.statement.end)
    return false;
  const scan = (part: Node) => mayReassignParameter(part, parameter, read.text, parameterOf);
  if (runsOnSelection(loop.initializer)) return scan(loop.initializer) || scan(loop.expression);
  const target = writtenBy(loop);
  return (
    (target !== undefined &&
      targetsOf(target).some(
        (each) => isIdentifier(each) && each.text === read.text && parameterOf(each) === parameter,
      )) ||
    scan(loop.expression)
  );
}

/** A default, a computed key or an evaluated target inside a destructuring pattern. */
function runsOnSelection(target: Node): boolean {
  const pending = [target];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (
      isComputedPropertyName(at) ||
      isBinaryExpression(at) ||
      isCallExpression(at) ||
      isElementAccessExpression(at) ||
      (isBindingElement(at) && at.initializer !== undefined) ||
      (isShorthandPropertyAssignment(at) && at.objectAssignmentInitializer !== undefined)
    )
      return true;
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

function iteratedExpression(loop: Node): Expression | undefined {
  return isForOfStatement(loop) || isForInStatement(loop) ? loop.expression : undefined;
}

/** The latest unconditional assignment before one statement, with later effects taking precedence. */
function previousAssignment(
  at: Node,
  name: string,
  parameter: ParameterDeclaration,
): LiteralSelection {
  if (!isBlock(at.parent)) {
    return UNKNOWN_SELECTION;
  }
  const statements: readonly Node[] = at.parent.statements;
  const index = statements.indexOf(at);
  for (const statement of statements.slice(0, index).toReversed()) {
    const expression = isExpressionStatement(statement)
      ? unwrapped(statement.expression)
      : undefined;
    if (
      expression !== undefined &&
      isBinaryExpression(expression) &&
      expression.operatorToken.kind === SyntaxKind.EqualsToken
    ) {
      const assigned = assignedParameter(expression, name, parameter);
      if (assigned !== undefined) {
        return assigned;
      }
    }
    if (mayReassignParameter(statement, parameter, name, parameterOf)) {
      return UNKNOWN_SELECTION;
    }
  }
  return { unknown: false, value: undefined };
}

/** The last selected target of a plain assignment, without evaluating pattern effects. */
function assignedParameter(
  expression: BinaryExpression,
  name: string,
  parameter: ParameterDeclaration,
): LiteralSelection | undefined {
  const target = targetsOf(expression.left).findLast(
    (each) => isIdentifier(each) && each.text === name && parameterOf(each) === parameter,
  );
  if (target === undefined) {
    return undefined;
  }
  const projection = assignmentProjection(target, expression.left);
  if (projection === undefined || includesApplication(expression.left)) {
    return UNKNOWN_SELECTION;
  }
  if (projection.fresh) {
    return { assigned: true, fresh: true, unknown: false, value: undefined };
  }
  let value: LiteralSelection = { unknown: false, value: expression.right };
  for (const step of projection.steps) {
    value = value.unknown ? UNKNOWN_SELECTION : selected(value.value, step.key);
    if (!value.unknown && omittedArgument(value.value, new Map())) {
      value = { unknown: false, value: step.fallback };
    }
  }
  return { ...value, assigned: true };
}
