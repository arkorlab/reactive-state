import {
  type ArrowFunction,
  type Block,
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isBlock,
  isCallExpression,
  isArrowFunction,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isParameterDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isThrowStatement,
  type MethodDeclaration,
  type Node,
  type ParameterDeclaration,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { immediateBody } from './immediate-body.ts';
import {
  metadataArguments,
  metadataParameters,
  type MetadataArgument,
  type MetadataSource,
  type PresentParameterArray,
  presentParameterArray,
  recordParameterArrays,
} from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { literalPropertyName } from './input-selections.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { assignedTo } from './write-declarations.ts';
import { membersGiven } from './write-members.ts';
import { type GeneratorConsumption, generatorReaches } from './write-observed-call-sites.ts';

type Helper =
  | ArrowFunction
  | FunctionDeclaration
  | FunctionExpression
  | MethodDeclaration
  | SetAccessorDeclaration;

export interface SetterInput {
  readonly declaration?: SetAccessorDeclaration | undefined;
  readonly value: Expression;
  readonly defaults: ReadonlySet<Expression>;
  readonly outer?: SetterInput;
  /** A regular helper invoked in the setter's execution retains its own argument positions. */
  readonly helper?: { readonly declaration: Helper; readonly inputs: ConstructorInputs };
}

/** One receiver that can land at an otherwise unresolved position. */
export interface PossibleHelperReceiver {
  readonly position: number;
  readonly value: Expression;
}

export interface InstanceHelper {
  readonly fn: Helper;
  readonly site: Expression;
  /** A separate source helper may receive the instance as an argument, with an unrelated this. */
  readonly foreignThis?: boolean;
  readonly roots: readonly Node[];
  readonly resume?: GeneratorConsumption | undefined;
  readonly inputs: Pick<ConstructorInputs, 'given' | 'unknownFrom'>;
  readonly bindings: MetadataSource['bindings'];
  readonly possibleReceiver?: PossibleHelperReceiver;
  readonly defaults: readonly Expression[];
  readonly caller: InstanceHelper | undefined;
  readonly setter?: SetterInput;
}

export interface HelperFieldSource {
  readonly value: Expression;
  readonly setter?: SetterInput;
  /** The argument was not supplied, but the assignment still executes. */
  readonly omitted?: true;
}

/** A written receiver method or class-owned callable field has an available body. */
function usableHelper(fn: Node): fn is Helper {
  if (
    !isMethodDeclaration(fn) &&
    !isArrowFunction(fn) &&
    !isFunctionExpression(fn) &&
    !isFunctionDeclaration(fn) &&
    !isSetAccessorDeclaration(fn)
  )
    return false;
  return fn.body !== undefined;
}

const ASYNC_ROOTS = new WeakMap<Node, readonly Node[]>();
const FIRST_ROOTS = new WeakMap<Node, readonly Node[]>();

export function isGeneratorHelper(fn: Node): boolean {
  return (
    (isFunctionDeclaration(fn) || isFunctionExpression(fn) || isMethodDeclaration(fn)) &&
    fn.asteriskToken !== undefined
  );
}

/** Async helpers contribute their synchronous prefix. Generator bodies start at iteration. */
function helperRoots(fn: Helper, body: Node, resume?: GeneratorConsumption): readonly Node[] {
  if (resume === undefined && isGeneratorHelper(fn)) return [];
  if (resume?.settled === true && isBlock(body)) return settledRoots(fn, body, resume.phase);
  if (resume?.phase === 'first') {
    const known = FIRST_ROOTS.get(body);
    if (known !== undefined) return known;
    const roots = immediateBody(body, 'possible').filter((root) =>
      generatorReaches('first', fn, root, false),
    );
    FIRST_ROOTS.set(body, roots);
    return roots;
  }
  const asynchronous = fn.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) === true;
  if (!asynchronous) return [body];
  const known = ASYNC_ROOTS.get(body);
  if (known !== undefined) return known;
  const roots = immediateBody(body, 'possible');
  ASYNC_ROOTS.set(body, roots);
  return roots;
}

/** An awaited next may execute past an await, up to its first yield or completion. */
function settledRoots(
  fn: Helper,
  body: Block,
  phase: GeneratorConsumption['phase'],
): readonly Node[] {
  const roots: Node[] = [];
  for (const statement of body.statements) {
    if (!generatorReaches(phase, fn, statement, false)) break;
    roots.push(statement);
    if (isReturnStatement(statement) || isThrowStatement(statement)) break;
  }
  return roots;
}

function canResume(fn: Helper, use: GeneratorConsumption | undefined): boolean {
  if (use === undefined) return true;
  return (
    isGeneratorHelper(fn) &&
    (use.async || fn.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) !== true)
  );
}

export function helperAt(
  fn: Node,
  call: CallExpression,
  seen: Set<Node>,
  context?: {
    readonly caller: InstanceHelper | undefined;
    readonly resume?: GeneratorConsumption | undefined;
    readonly invocation?:
      | {
          readonly inputs: ConstructorInputs;
          readonly foreignThis: boolean;
          readonly possibleReceivers?: readonly PossibleHelperReceiver[];
        }
      | undefined;
  },
): readonly InstanceHelper[] {
  if (seen.has(fn) || !usableHelper(fn) || fn.body === undefined) return [];
  const resume = context?.resume;
  if (!canResume(fn, resume)) return [];
  const caller = context?.caller;
  if (activeHelper(caller, call, fn)) return [];
  seen.add(fn);
  const invocation = context?.invocation;
  const outer = caller?.setter;
  const inputs = invocation?.inputs ?? writtenInputs(call);
  const helper = {
    ...helperWork(fn, fn.body, {
      site: call,
      inputs,
      caller,
      resume,
    }),
    ...(invocation !== undefined && { foreignThis: invocation.foreignThis }),
  };
  if (outer === undefined && invocation === undefined) return [helper];
  const setter: SetterInput = {
    declaration: outer?.declaration,
    value: call,
    defaults: new Set(helper.defaults),
    ...(outer !== undefined && { outer }),
    helper: { declaration: fn, inputs },
  };
  const receivers = invocation?.possibleReceivers;
  return receivers === undefined
    ? [{ ...helper, setter }]
    : receivers.map((possibleReceiver) => ({ ...helper, possibleReceiver, setter: { ...setter } }));
}

export type FollowedSetters = Map<Node, Map<Expression, Set<SetterInput | undefined>>>;

interface SetterWrite {
  readonly target: Expression;
  readonly source: HelperFieldSource;
  readonly caller: InstanceHelper | undefined;
}

function activeHelper(caller: InstanceHelper | undefined, site: Expression, fn: Node): boolean {
  for (let frame = caller; frame !== undefined; frame = frame.caller)
    if (frame.site === site && frame.fn === fn) return true;
  return false;
}

const EMPTY_BINDINGS: MetadataSource['bindings'] = new Map<ParameterDeclaration, Expression>();

export function setterAt(
  fn: Node,
  write: SetterWrite,
  followed: FollowedSetters,
): readonly InstanceHelper[] {
  if (
    !isSetAccessorDeclaration(fn) ||
    fn.body === undefined ||
    activeHelper(write.caller, write.target, fn)
  )
    return [];
  const {
    target,
    source: { value, setter: outer, omitted },
    caller,
  } = write;
  const values = followed.get(fn) ?? new Map<Expression, Set<SetterInput | undefined>>();
  const scopes = values.get(value) ?? new Set<SetterInput | undefined>();
  if (scopes.has(outer)) return [];
  followed.set(fn, values.set(value, scopes.add(outer)));
  const inputs = { given: [omitted === true ? undefined : value] };
  const helper = helperWork(fn, fn.body, { site: target, inputs, caller });
  const enclosing = outer ?? setterCaller(caller, value);
  const setter = {
    declaration: fn,
    value,
    defaults: new Set(helper.defaults),
    ...(enclosing !== undefined && { outer: enclosing }),
  };
  return [{ ...helper, setter }];
}

/** A setter argument may contain a formal read inside the method that supplied it. */
function setterCaller(
  caller: InstanceHelper | undefined,
  value: Expression,
): SetterInput | undefined {
  if (
    caller === undefined ||
    caller.setter !== undefined ||
    value.pos < caller.fn.pos ||
    value.end > caller.fn.end
  )
    return undefined;
  const pending = [caller];
  let current = caller.caller;
  while (current !== undefined && current.setter === undefined) {
    pending.push(current);
    current = current.caller;
  }
  let outer = current?.setter;
  for (const frame of pending.toReversed()) {
    if (!isCallExpression(frame.site)) continue;
    outer = {
      value: frame.site,
      defaults: new Set(frame.defaults),
      helper: { declaration: frame.fn, inputs: { ...frame.inputs, site: frame.site } },
      ...(outer !== undefined && { outer }),
    };
  }
  return outer;
}

function helperWork(
  fn: Helper,
  body: Node,
  context: Pick<InstanceHelper, 'site' | 'inputs' | 'caller' | 'resume'>,
): InstanceHelper {
  const { inputs, caller } = context;
  const bindings = metadataArguments(fn, inputs.given, caller?.bindings ?? EMPTY_BINDINGS);
  const defaults = metadataDefaults(fn, bindings, {
    unknownFrom: inputs.unknownFrom,
    provesMembers: isSetAccessorDeclaration(fn) ? setterArgumentMembers : accessorLiteralArgument,
  });
  return {
    ...context,
    fn,
    roots: helperRoots(fn, body, context.resume),
    defaults,
    bindings: carriedBindings(fn, bindings, inputs.unknownFrom),
  };
}

/** A nested call can use fixed inputs, but cannot see the unknown tail as missing arguments. */
function carriedBindings(
  fn: Helper,
  bindings: MetadataSource['bindings'],
  unknownFrom: number | undefined,
): MetadataSource['bindings'] {
  if (unknownFrom === undefined) return bindings;
  const uncertain = new Set(
    metadataParameters(fn).filter(
      (parameter, index) => index >= unknownFrom || parameter.dotDotDotToken !== undefined,
    ),
  );
  if (uncertain.size === 0) return bindings;
  const fixed = new Map<ParameterDeclaration, MetadataArgument>();
  const arrays = new Map<ParameterDeclaration, PresentParameterArray>();
  for (const [parameter, value] of bindings) {
    if (uncertain.has(parameter)) continue;
    fixed.set(parameter, value);
    const array = presentParameterArray(bindings, parameter);
    if (array !== undefined) arrays.set(parameter, array);
  }
  recordParameterArrays(fixed, arrays);
  return fixed;
}

/** Fresh written member names are fixed even where a sibling's actual value is opaque. */
function setterArgumentMembers(value: Expression): boolean {
  const argument = unwrapped(value);
  if (isArrayLiteralExpression(argument))
    return !argument.elements.some((element) => isSpreadElement(element));
  if (!isObjectLiteralExpression(argument)) return accessorLiteralArgument(value);
  return argument.properties.every((property) => {
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return false;
    const key = literalPropertyName(property.name);
    return key !== undefined && key !== '__proto__';
  });
}

/** The original value assigned by a helper, with a direct unchanged formal projected at the call. */
export function helperFieldValues(
  value: Expression,
  helper: InstanceHelper | undefined,
): readonly HelperFieldSource[] {
  const setter = helper?.setter;
  const written = { value, ...(setter !== undefined && { setter }) };
  if (helper === undefined || (setter === undefined && helper.caller !== undefined))
    return [written];
  const seen = new Set<Expression>();
  let at = unwrapped(value);
  while (isIdentifier(at) && !seen.has(at)) {
    seen.add(at);
    const parameter = frameDeclarationOf(at);
    if (
      parameter !== undefined &&
      isParameterDeclaration(parameter) &&
      parameter.parent === helper.fn
    ) {
      const projected = projectedParameter(at, parameter, helper);
      if (projected?.length === 0) return [{ ...written, omitted: true }];
      return projected ?? [written];
    }
    const initial = constantInitializer(at);
    if (initial === undefined) break;
    at = unwrapped(initial);
  }
  return [written];
}

function projectedParameter(
  name: Identifier,
  parameter: ParameterDeclaration,
  helper: InstanceHelper,
): readonly HelperFieldSource[] | undefined {
  const { given, unknownFrom } = helper.inputs;
  const index = metadataParameters(helper.fn).indexOf(parameter);
  if (
    index === -1 ||
    !isIdentifier(parameter.name) ||
    parameter.dotDotDotToken !== undefined ||
    (unknownFrom !== undefined && index >= unknownFrom) ||
    assignedTo(parameter, name).length > 0 ||
    membersGiven(name).length > 0
  )
    return undefined;
  const actual = given[index];
  const fallback = parameter.initializer;
  const setter = helper.setter;
  const outer = setter?.outer;
  const values: HelperFieldSource[] =
    actual === undefined ? [] : [{ value: actual, ...(outer !== undefined && { setter: outer }) }];
  if (fallback !== undefined && helper.defaults.includes(fallback))
    values.push({ value: fallback, ...(setter !== undefined && { setter }) });
  return values;
}
