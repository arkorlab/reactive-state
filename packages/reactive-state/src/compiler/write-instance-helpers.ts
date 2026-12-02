import {
  type ArrowFunction,
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  type MethodDeclaration,
  type Node,
  type ParameterDeclaration,
  type PropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf, memberEntries } from './class-member-entries.ts';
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

type Bodies = readonly Node[];
type Entries = ReadonlyMap<string, Bodies>;

const OWN_FIELDS = new WeakMap<Node, Entries>();
const OWN_METHODS = new WeakMap<Node, Entries>();
const HELPER_METHODS = new WeakMap<Node, Map<string, Bodies>>();
const SELECTORS = new WeakMap<ClassLikeDeclaration, readonly string[]>();

function selectorNames(declared: ClassLikeDeclaration): readonly string[] {
  const known = SELECTORS.get(declared);
  if (known !== undefined) return known;
  const found = new Set<string>();
  for (const member of declared.members) {
    if (
      isMethodDeclaration(member) ||
      isPropertyDeclaration(member) ||
      isGetAccessorDeclaration(member) ||
      isSetAccessorDeclaration(member)
    ) {
      const key = keyOf(member.name);
      if (key !== undefined) found.add(key);
    }
  }
  const keys = [...found];
  SELECTORS.set(declared, keys);
  return keys;
}

/**
 * A sentinel means this phase can leave a lower-priority entry visible. An overwritten sentinel
 * with no body is a real shadow, including an unread field initializer or accessor.
 */
function ownEntries(
  declared: ClassLikeDeclaration,
  fields: boolean,
  before?: PropertyDeclaration,
): Entries {
  const entries = fields ? OWN_FIELDS : OWN_METHODS;
  const scope = before ?? declared;
  const cached = entries.get(scope);
  if (cached !== undefined) return cached;
  const keys = selectorNames(declared);
  const methods = new Map<string, Node | Bodies>();
  for (const key of keys) methods.set(key, declared);
  memberEntries(declared, methods, { statics: false, fields, before });
  const found = new Map<string, Bodies>();
  for (const key of keys) {
    const selected = methods.get(key);
    if (selected !== declared) found.set(key, entryBodies(selected));
  }
  entries.set(scope, found);
  return found;
}

function entryBodies(selected: Node | Bodies | undefined): Bodies {
  if (selected === undefined) return [];
  return 'kind' in selected ? [selected] : selected;
}

interface HelperBases {
  readonly classes: readonly ClassLikeDeclaration[];
  readonly other: boolean;
}

const HELPER_BASES = new WeakMap<ClassLikeDeclaration, HelperBases>();

/** Every source base of this class, with any unread ancestry left possible. */
function helperBases(declared: ClassLikeDeclaration): HelperBases {
  const known = HELPER_BASES.get(declared);
  if (known !== undefined) return known;
  const clause = declared.heritageClauses?.find(({ token }) => token === SyntaxKind.ExtendsKeyword);
  const [base] = clause?.types ?? [];
  const candidates =
    base !== undefined && isExpressionWithTypeArguments(base)
      ? candidatesOf(base.expression)
      : undefined;
  const classes =
    candidates?.values.filter((value) => isClassDeclaration(value) || isClassExpression(value)) ??
    [];
  const other =
    base !== undefined &&
    (candidates === undefined ||
      candidates.unresolved ||
      classes.length !== candidates.values.length);
  const result = { classes, other };
  HELPER_BASES.set(declared, result);
  return result;
}

interface Selection {
  readonly declared: ClassLikeDeclaration;
  readonly prototype: Bodies | undefined;
}

/** Carry the nearest written prototype while checking which base can install an own field. */
function inheritedPrototypes(
  { declared, prototype }: Selection,
  key: string,
  found: Set<Node>,
): readonly Selection[] {
  const nearest = prototype ?? ownEntries(declared, false).get(key);
  const { classes, other } = helperBases(declared);
  if (nearest !== undefined && (other || classes.length === 0)) {
    for (const fn of nearest) found.add(fn);
  }
  return classes.map((each) => ({ declared: each, prototype: nearest }));
}

/** Installed fields shadow the whole prototype chain, including the derived prototype. */
function inheritedBodies(
  root: ClassLikeDeclaration,
  key: string,
  before?: PropertyDeclaration,
): Bodies {
  const found = new Set<Node>();
  const seen = new Map<ClassLikeDeclaration, Set<Bodies | undefined>>();
  const pending: Selection[] = [{ declared: root, prototype: undefined }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { declared, prototype } = next;
    const visited = seen.get(declared) ?? new Set<Bodies | undefined>();
    if (visited.has(prototype)) continue;
    seen.set(declared, visited.add(prototype));
    const field = ownEntries(declared, true, declared === root ? before : undefined).get(key);
    if (field !== undefined) {
      for (const fn of field) found.add(fn);
      continue;
    }
    pending.push(...inheritedPrototypes(next, key, found));
  }
  return [...found];
}

function helperMethods(
  declared: ClassLikeDeclaration,
  key: string,
  before?: PropertyDeclaration,
): Bodies {
  const scope = before ?? declared;
  const methods = HELPER_METHODS.get(scope) ?? new Map<string, Bodies>();
  const known = methods.get(key);
  if (known !== undefined) return known;
  const bodies = inheritedBodies(declared, key, before);
  methods.set(key, bodies);
  HELPER_METHODS.set(scope, methods);
  return bodies;
}

/** Follow available same-receiver method bodies once at each written call-and-method pair. */
export function instanceHelperSites(
  declared: ClassLikeDeclaration,
  ownReceiver: OwnReceiver,
  beforeField?: PropertyDeclaration,
): (call: CallExpression, nested: boolean) => readonly InstanceHelper[] {
  const seen = new Map<CallExpression, Set<Node>>();
  return (call, nested) => {
    const target = unwrapped(call.expression);
    if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return [];
    const key = frameMemberName(target);
    if (key === undefined || !ownReceiver(target.expression)) return [];
    const values = helperMethods(declared, key, beforeField);
    if (values.length === 0) return [];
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
