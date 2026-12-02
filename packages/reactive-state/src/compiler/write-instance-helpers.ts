import {
  type ArrowFunction,
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrowFunction,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isParameterDeclaration,
  isPropertyAccessExpression,
  type MethodDeclaration,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { memberEntries } from './class-member-entries.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { immediateBody } from './immediate-body.ts';
import { metadataArguments, metadataParameters } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { assignedTo } from './write-declarations.ts';
import { membersGiven } from './write-members.ts';

type Helper = ArrowFunction | FunctionDeclaration | FunctionExpression | MethodDeclaration;

export interface InstanceHelper {
  readonly fn: Helper;
  readonly roots: readonly Node[];
  readonly inputs: ConstructorInputs;
  readonly defaults: readonly Expression[];
  readonly nested: boolean;
}

type OwnReceiver = (value: Expression) => boolean;

/** A written receiver method or class-owned callable field has an available body. */
function usableHelper(fn: Node): fn is Helper {
  if (
    !isMethodDeclaration(fn) &&
    !isArrowFunction(fn) &&
    !isFunctionExpression(fn) &&
    !isFunctionDeclaration(fn)
  )
    return false;
  return fn.body !== undefined;
}

const ASYNC_ROOTS = new WeakMap<Node, readonly Node[]>();

/** Async helpers contribute their synchronous prefix. Generator bodies start at iteration. */
function helperRoots(fn: Helper, body: Node): readonly Node[] {
  if (!isArrowFunction(fn) && fn.asteriskToken !== undefined) return [];
  const asynchronous = fn.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) === true;
  if (!asynchronous) return [body];
  const known = ASYNC_ROOTS.get(body);
  if (known !== undefined) return known;
  const roots = immediateBody(body, 'possible');
  ASYNC_ROOTS.set(body, roots);
  return roots;
}

const METHODS = new WeakMap<ClassLikeDeclaration, ReadonlyMap<string, Node | readonly Node[]>>();

function helperMethods(
  declared: ClassLikeDeclaration,
): ReadonlyMap<string, Node | readonly Node[]> {
  const known = METHODS.get(declared);
  if (known !== undefined) return known;
  const methods = new Map<string, Node | readonly Node[]>();
  memberEntries(declared, methods, { statics: false, fields: false });
  memberEntries(declared, methods, { statics: false, fields: true });
  METHODS.set(declared, methods);
  return methods;
}

/** Follow available same-receiver method bodies once at each written call-and-method pair. */
export function instanceHelperSites(
  declared: ClassLikeDeclaration,
  ownReceiver: OwnReceiver,
): (call: CallExpression, nested: boolean) => readonly InstanceHelper[] {
  const seen = new Map<CallExpression, Set<Node>>();
  return (call, nested) => {
    const target = unwrapped(call.expression);
    if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return [];
    const key = frameMemberName(target);
    if (key === undefined || !ownReceiver(target.expression)) return [];
    const possible = helperMethods(declared).get(key);
    if (possible === undefined) return [];
    const values: readonly Node[] = Array.isArray(possible) ? possible : [possible as Node];
    const followed = seen.get(call) ?? new Set<Node>();
    seen.set(call, followed);
    return values.flatMap((fn) => helperAt(fn, call, nested, followed));
  };
}

function helperAt(
  fn: Node,
  call: CallExpression,
  nested: boolean,
  seen: Set<Node>,
): readonly InstanceHelper[] {
  if (seen.has(fn) || !usableHelper(fn) || fn.body === undefined) return [];
  seen.add(fn);
  const inputs = writtenInputs(call);
  const bindings = metadataArguments(fn, inputs.given, new Map());
  const defaults = metadataDefaults(fn, bindings, {
    unknownFrom: inputs.unknownFrom,
    provesMembers: accessorLiteralArgument,
  });
  return [{ fn, roots: helperRoots(fn, fn.body), inputs, defaults, nested }];
}

/** The original value assigned by a helper, with a direct unchanged formal projected at the call. */
export function helperFieldValues(
  value: Expression,
  helper: InstanceHelper,
): readonly Expression[] {
  if (helper.nested) return [value];
  const seen = new Set<Expression>();
  let at = unwrapped(value);
  while (isIdentifier(at) && !seen.has(at)) {
    seen.add(at);
    const parameter = frameDeclarationOf(at);
    if (
      parameter !== undefined &&
      isParameterDeclaration(parameter) &&
      parameter.parent === helper.fn
    )
      return projectedParameter(at, parameter, helper) ?? [value];
    const initial = constantInitializer(at);
    if (initial === undefined) break;
    at = unwrapped(initial);
  }
  return [value];
}

function projectedParameter(
  name: Identifier,
  parameter: ParameterDeclaration,
  helper: InstanceHelper,
): readonly Expression[] | undefined {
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
  const values = actual === undefined ? [] : [actual];
  if (fallback !== undefined && helper.defaults.includes(fallback)) values.push(fallback);
  return values;
}
