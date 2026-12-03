import {
  type ArrowFunction,
  type CallExpression,
  type ClassLikeDeclaration,
  type ElementAccessExpression,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isParameterDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  type MethodDeclaration,
  type Node,
  type PrivateIdentifier,
  type ParameterDeclaration,
  type PropertyAccessExpression,
  type PropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { instanceHomeOf } from './class-instance-home.ts';
import { instanceFieldBodies, keyOf } from './class-member-entries.ts';
import { privateSelector } from './class-private-names.ts';
import { constantKey, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { immediateBody } from './immediate-body.ts';
import { metadataArguments, metadataParameters } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { assignedTo } from './write-declarations.ts';
import {
  constructorHelperOverride,
  privateFieldMethods,
} from './write-instance-helper-overrides.ts';
import {
  isPrototypeMember,
  namedPrototypeBodies,
  prototypeChoices,
} from './write-instance-prototype-entries.ts';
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
type Selector = string | undefined;

interface FieldEntry {
  readonly position: number;
  readonly bodies: Bodies;
}

type FieldIndex = ReadonlyMap<string | undefined, readonly FieldEntry[]>;
const OWN_FIELDS = new WeakMap<ClassLikeDeclaration, FieldIndex>();
const HELPER_METHODS = new WeakMap<ClassLikeDeclaration, WeakMap<Node, Map<Selector, Bodies>>>();

/** An own field can shadow the prototype even when it has no known callable body. */
function indexedFields(declared: ClassLikeDeclaration): FieldIndex {
  const cached = OWN_FIELDS.get(declared);
  if (cached !== undefined) return cached;
  const found = new Map<string | undefined, FieldEntry[]>();
  for (const member of declared.members) {
    if (!isPropertyDeclaration(member)) continue;
    const bodies = instanceFieldBodies(member);
    if (bodies === undefined) continue;
    const { name } = member;
    const key = isComputedPropertyName(name) ? constantKey(name.expression) : keyOf(name);
    const entries = found.get(key) ?? [];
    entries.push({ position: member.pos, bodies });
    found.set(key, entries);
  }
  OWN_FIELDS.set(declared, found);
  return found;
}

/** The last own entry installed before the field currently being evaluated. */
function lastFieldBefore(entries: readonly FieldEntry[], before?: PropertyDeclaration): number {
  if (before === undefined) return entries.length - 1;
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const position = entries[middle]?.position ?? Infinity;
    if (position < before.pos) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function ownFieldAt(
  declared: ClassLikeDeclaration,
  key: string,
  before?: PropertyDeclaration,
): FieldEntry | undefined {
  const entries = indexedFields(declared).get(key);
  return entries === undefined ? undefined : entries[lastFieldBefore(entries, before)];
}

/** An installed computed field can supply the method when its key is still unread. */
function possibleComputedFields(
  declared: ClassLikeDeclaration,
  definite: FieldEntry | undefined,
  before: PropertyDeclaration | undefined,
  found: Set<Node>,
): void {
  const entries = indexedFields(declared).get(undefined);
  if (entries === undefined) return;
  for (let index = lastFieldBefore(entries, before); index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || (definite !== undefined && entry.position <= definite.position))
      break;
    for (const fn of entry.bodies) found.add(fn);
  }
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
  readonly installed: boolean;
}

/** Carry the nearest written prototype while checking which base can install an own field. */
function inheritedPrototypes(
  { declared, prototype, installed }: Selection,
  key: Selector,
  found: Set<Node>,
): readonly Selection[] {
  const choices = prototype === undefined ? prototypeChoices(declared, key) : [prototype];
  const { classes, other } = helperBases(declared);
  return choices.flatMap((nearest) => {
    if (installed && nearest !== undefined && (other || classes.length === 0)) {
      for (const fn of nearest) found.add(fn);
    }
    return classes.map((each) => ({ declared: each, prototype: nearest, installed }));
  });
}

interface ReceiverPhase {
  readonly root: ClassLikeDeclaration;
  readonly phase: ClassLikeDeclaration;
  readonly before: PropertyDeclaration | undefined;
}

function installedField(
  selection: Selection,
  key: Selector,
  { root, phase, before }: ReceiverPhase,
  found: Set<Node>,
): Bodies | undefined {
  const { declared, installed } = selection;
  if (!installed && declared !== phase) return undefined;
  const override =
    installed && key !== undefined ? constructorHelperOverride(declared, key, root) : undefined;
  if (override !== undefined) return override;
  const point = declared === phase ? before : undefined;
  const field = key === undefined ? undefined : ownFieldAt(declared, key, point);
  possibleComputedFields(declared, field, point, found);
  return field?.bodies;
}

/** The receiver's methods are already visible. Fields from classes above the current phase are not. */
function inheritedBodies(
  root: ClassLikeDeclaration,
  phase: ClassLikeDeclaration,
  key: Selector,
  before?: PropertyDeclaration,
): Bodies {
  const found = new Set<Node>();
  const entering = new Map<ClassLikeDeclaration, Set<Bodies | undefined>>();
  const active = new Map<ClassLikeDeclaration, Set<Bodies | undefined>>();
  const pending: Selection[] = [{ declared: root, prototype: undefined, installed: false }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { declared, prototype } = next;
    const installed = next.installed || declared === phase;
    const seen = installed ? active : entering;
    const visited = seen.get(declared) ?? new Set<Bodies | undefined>();
    if (visited.has(prototype)) continue;
    seen.set(declared, visited.add(prototype));
    const field = installedField(next, key, { root, phase, before }, found);
    if (field !== undefined) {
      for (const fn of field) found.add(fn);
      continue;
    }
    pending.push(...inheritedPrototypes({ ...next, installed }, key, found));
  }
  return [...found];
}

function helperMethods(
  root: ClassLikeDeclaration,
  key: Selector,
  phase: ClassLikeDeclaration,
  before?: PropertyDeclaration,
): Bodies {
  const scope = before ?? phase;
  const phases = HELPER_METHODS.get(root) ?? new WeakMap<Node, Map<Selector, Bodies>>();
  const methods = phases.get(scope) ?? new Map<Selector, Bodies>();
  const known = methods.get(key);
  if (known !== undefined) return known;
  const bodies = inheritedBodies(root, phase, key, before);
  methods.set(key, bodies);
  phases.set(scope, methods);
  HELPER_METHODS.set(root, phases);
  return bodies;
}

const SUPER_METHODS = new WeakMap<ClassLikeDeclaration, Map<Selector, Bodies>>();

/** Explicit `super` starts at the lexical base prototypes, without any installed instance fields. */
function superMethods(home: ClassLikeDeclaration, key: Selector): Bodies {
  const methods = SUPER_METHODS.get(home) ?? new Map<Selector, Bodies>();
  const known = methods.get(key);
  if (known !== undefined) return known;
  const found = new Set<Node>();
  const visited = new Set<ClassLikeDeclaration>([home]);
  const pending = [...helperBases(home).classes];
  for (let base = pending.pop(); base !== undefined; base = pending.pop()) {
    if (visited.has(base)) continue;
    visited.add(base);
    for (const bodies of prototypeChoices(base, key)) {
      if (bodies === undefined) pending.push(...helperBases(base).classes);
      else for (const fn of bodies) found.add(fn);
    }
  }
  const bodies = [...found];
  methods.set(key, bodies);
  SUPER_METHODS.set(home, methods);
  return bodies;
}

const PUBLIC_SELECTORS = new WeakMap<ClassLikeDeclaration, readonly Selector[]>();

/** A computed call can select any written public key or a still-unread computed declaration. */
function publicSelectors(root: ClassLikeDeclaration): readonly Selector[] {
  const cached = PUBLIC_SELECTORS.get(root);
  if (cached !== undefined) return cached;
  const found = new Set<Selector>([undefined]);
  const pending = [root];
  const seen = new Set<ClassLikeDeclaration>();
  for (let declared = pending.pop(); declared !== undefined; declared = pending.pop()) {
    if (seen.has(declared)) continue;
    seen.add(declared);
    for (const member of declared.members) {
      if (
        (!isPrototypeMember(member) && !isPropertyDeclaration(member)) ||
        isPrivateIdentifier(member.name) ||
        member.modifiers?.some(({ kind }) => kind === SyntaxKind.StaticKeyword) === true
      )
        continue;
      const { name } = member;
      found.add(isComputedPropertyName(name) ? constantKey(name.expression) : keyOf(name));
    }
    pending.push(...helperBases(declared).classes);
  }
  const keys = [...found];
  PUBLIC_SELECTORS.set(root, keys);
  return keys;
}

function targetMethods(
  target: PropertyAccessExpression | ElementAccessExpression,
  call: CallExpression,
  ownReceiver: OwnReceiver,
  { root, phase, before }: ReceiverPhase,
): Bodies {
  const receiver = target.expression;
  if (isPropertyAccessExpression(target) && isPrivateIdentifier(target.name))
    return ownReceiver(receiver)
      ? privateInstanceMethods(target.name, call, ownReceiver, { root, phase, before })
      : [];
  const key = frameMemberName(target);
  if (receiver.kind === SyntaxKind.SuperKeyword) {
    const home = instanceHomeOf(receiver);
    if (home === undefined) return [];
    return key === undefined
      ? publicSelectors(home.owner).flatMap((name) => superMethods(home.owner, name))
      : superMethods(home.owner, key);
  }
  if (!ownReceiver(receiver)) return [];
  const keys = key === undefined ? publicSelectors(root) : [key];
  return keys.flatMap((name) => {
    const override =
      before === undefined && name !== undefined
        ? constructorHelperOverride(phase, name, root, call)
        : undefined;
    return override ?? helperMethods(root, name, phase, before);
  });
}

/** Follow available same-receiver method bodies once at each written call-and-method pair. */
export function instanceHelperSites(
  declared: ClassLikeDeclaration,
  ownReceiver: OwnReceiver,
  beforeField?: PropertyDeclaration,
  receiverClass = declared,
): (call: CallExpression, nested: boolean) => readonly InstanceHelper[] {
  const seen = new Map<CallExpression, Set<Node>>();
  const context = { root: receiverClass, phase: declared, before: beforeField };
  return (call, nested) => {
    const target = unwrapped(call.expression);
    if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return [];
    const values = targetMethods(target, call, ownReceiver, context);
    if (values.length === 0) return [];
    const followed = seen.get(call) ?? new Set<Node>();
    seen.set(call, followed);
    return values.flatMap((fn) => helperAt(fn, call, nested, followed));
  };
}

const BRANDED_PHASES = new WeakMap<ClassLikeDeclaration, ReadonlySet<ClassLikeDeclaration>>();

/** Private methods are installed by the current construction phase or a source base already entered. */
function brandedIn(phase: ClassLikeDeclaration): ReadonlySet<ClassLikeDeclaration> {
  const known = BRANDED_PHASES.get(phase);
  if (known !== undefined) return known;
  const found = new Set<ClassLikeDeclaration>();
  const pending = [phase];
  for (let declared = pending.pop(); declared !== undefined; declared = pending.pop()) {
    if (found.has(declared)) continue;
    found.add(declared);
    pending.push(...helperBases(declared).classes);
  }
  BRANDED_PHASES.set(phase, found);
  return found;
}

function privateInstanceMethods(
  name: PrivateIdentifier,
  call: CallExpression,
  ownReceiver: OwnReceiver,
  { phase, before }: ReceiverPhase,
): Bodies {
  const selected = privateSelector(name);
  if (selected === undefined || !brandedIn(phase).has(selected.owner)) return [];
  const { key, owner } = selected;
  const installed = ownFieldAt(owner, key, owner === phase ? before : undefined);
  if (installed === undefined) return namedPrototypeBodies(owner, key) ?? [];
  if (owner === phase && before !== undefined) return installed.bodies;
  const read = { key, call, ownReceiver };
  const inherited = privateFieldMethods(owner, read, installed.bodies);
  return owner === phase || before !== undefined
    ? inherited
    : privateFieldMethods(phase, read, inherited);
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
