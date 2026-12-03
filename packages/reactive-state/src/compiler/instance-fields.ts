import {
  type ArrowFunction,
  type BinaryExpression,
  type Block,
  type CallExpression,
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  type ForOfStatement,
  type FunctionDeclaration,
  type FunctionExpression,
  isArrowFunction,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isHeritageClause,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isReturnStatement,
  isSourceFile,
  isSpreadElement,
  type Node,
  type PropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { eagerBody } from './answers.ts';
import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { ownsThis } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { assignmentPatternDefault } from './framed-assignment-patterns.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unselectedBranch } from './framed-branches.ts';
import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { patternMemberWrites, unusedAssignmentDefaults } from './framed-pattern-members.ts';
import { patternSourceValues, selectedValues } from './framed-selected-sources.ts';
import { constantInitializer } from './framed-sources.ts';
import { definedExpressions } from './held-class-methods.ts';
import { metadataArguments } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { mutatorCallInputs } from './write-collection-mutators.ts';
import { writtenInputs } from './write-constructor-inputs.ts';
import { detachedReceiver, type ReceiverCapture } from './write-instance-captures.ts';
import {
  helperFieldValues,
  type InstanceHelper,
  instanceHelperSites,
} from './write-instance-helpers.ts';
import { memberName } from './write-member-names.ts';
import { nativeMemberDefinitions } from './write-members.ts';
import { quietInstanceMutator } from './write-quiet-instance-methods.ts';
import { spreadElements } from './write-spread-elements.ts';

/**
 * The instance fields a source class's own code fills as a `new` of it runs, before any method
 * does: its own initializers and the writes they run; its parameter properties,
 * `constructor(readonly box: Box)`; and what its constructor gives a member of `this`, by `=`,
 * `??=`, `||=` or `&&=`, or copies onto it, `Object.assign(this, …)`. This also includes values
 * a mutator stores in an instance-field collection or a native data definition installs. A
 * synchronous arrow called in place shares the enclosing `this`.
 * A function a `new` may make instances of — no arrow, no generator, no async function — fills
 * its instance's fields by its own code alike. Each field says which constructor's code fills it,
 * whose formals its value may read; and a class names the source constructors its `extends` may be,
 * whose constructors its own hands what `super(…)` is.
 */

/** What a `new` may make an instance of in the code: a class, or a function. */
export type Constructible = ClassLikeDeclaration | FunctionDeclaration | FunctionExpression;

/** The code that runs as an instance is made: a class's constructor, or a function itself. */
export type ConstructorLike = ConstructorDeclaration | FunctionDeclaration | FunctionExpression;

/** A field of an instance, and what fills it. */
export interface InstanceField {
  /** The keys it is at off the instance: none the code computes; none at all of what is copied. */
  readonly keys: readonly (string | undefined)[];
  /** What the class's code fills it with. */
  readonly value: Expression;
  /** The constructor whose code fills it, of whose formals its value may be. */
  readonly owner?: ConstructorLike;
  /** The parameter or binding initializer that must run for this write. */
  readonly fromDefault?: Expression;
  /** A native property definition writes an own entry without invoking a setter. */
  readonly defined?: true;
}

/** The source constructors a class may extend, with a view for readers following class bases. */
export interface Bases {
  readonly classes: readonly ClassLikeDeclaration[];
  readonly constructibles: readonly Constructible[];
  /** Whether some base is not a known source class. */
  readonly other: boolean;
}

/** The operators that give the member on their left what stands on their right. */
const GIVING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** The modifiers that make a constructor's parameter a field of the instance too. */
const PARAMETER_PROPERTIES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.OverrideKeyword,
  SyntaxKind.PrivateKeyword,
  SyntaxKind.ProtectedKeyword,
  SyntaxKind.PublicKeyword,
  SyntaxKind.ReadonlyKeyword,
]);

/** The modifiers of a property no instance holds. */
const NO_INSTANCE: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AbstractKeyword,
  SyntaxKind.DeclareKeyword,
  SyntaxKind.StaticKeyword,
]);

/** Whether `node` is what a `new` may make an instance of: a class, or a function with a body. */
export function isConstructible(node: Node): node is Constructible {
  if (isClassDeclaration(node) || isClassExpression(node)) return true;
  return (
    (isFunctionDeclaration(node) || isFunctionExpression(node)) &&
    node.body !== undefined &&
    node.asteriskToken === undefined &&
    node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) !== true
  );
}

/** Every class or function a constructed value may be, through lexical aliases. */
export function constructiblesOf(value: Node): readonly Constructible[] {
  return candidatesOf(value).values.filter((each) => isConstructible(each));
}

/** Whether `declared` is a class. */
function isClassLike(declared: Node): declared is ClassLikeDeclaration {
  return isClassDeclaration(declared) || isClassExpression(declared);
}

/** The code that runs as a `new` of `declared` does: a class's constructor with a body, past overloads. */
export function constructorOf(declared: Constructible): ConstructorLike | undefined {
  if (!isClassLike(declared)) return declared;
  return declared.members.find(
    (member): member is ConstructorDeclaration =>
      isConstructorDeclaration(member) && member.body !== undefined,
  );
}

/** Whether `node` is code of `ctor`'s own: no function, arrow or class stands between them. */
export function directlyIn(node: Node, ctor: ConstructorLike): boolean {
  for (let at = node.parent; at !== ctor; at = at.parent) {
    if (isSourceFile(at) || ownsThis(at) || isArrowFunction(at)) return false;
  }
  return true;
}

interface Visit {
  readonly node: Node;
  readonly after: boolean;
  readonly helper?: InstanceHelper;
}

type VisitNode = (node: Node, helper?: InstanceHelper) => void;

type FollowMethod = (call: CallExpression, nested: boolean) => readonly InstanceHelper[];

/** Calls and writes run after their operands, including any synchronous arrow body on the way. */
function ownNodes(root: Node, visit: VisitNode, following?: FollowMethod): void {
  const pending: Visit[] = [{ node: root, after: false }];
  const children: Node[] = [];
  const unusedDefaults = new Set<Node>();
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    const { node } = step;
    if (unusedDefaults.has(node)) continue;
    if (step.after) {
      completeVisit(step, visit, pending, following);
      continue;
    }
    if (isForOfStatement(node)) {
      visitIteration(node, step, pending);
      continue;
    }
    for (const fallback of unusedAssignmentDefaults(node, framedQuietData))
      unusedDefaults.add(fallback);
    if (isBinaryExpression(node) || isCallExpression(node)) pending.push({ ...step, after: true });
    ownChildren(node, children);
    for (let child = children.pop(); child !== undefined; child = children.pop())
      pending.push({ ...step, node: child });
  }
}

/** Evaluate the iterable first, then any assignment and body of an iteration. */
function visitIteration(node: ForOfStatement, step: Visit, pending: Visit[]): void {
  const iterable = unwrapped(node.expression);
  if (!isArrayLiteralExpression(iterable) || iterable.elements.length > 0) {
    pending.push(
      { ...step, node: node.statement },
      { ...step, after: true },
      { ...step, node: node.initializer },
    );
  }
  pending.push({ ...step, node: node.expression });
}

/** Follow a source receiver helper after evaluating its written arguments. */
function completeVisit(
  { node, helper }: Visit,
  visit: VisitNode,
  pending: Visit[],
  following: FollowMethod | undefined,
): void {
  visit(node, helper);
  if (following === undefined || !isCallExpression(node)) return;
  const calls = following(node, helper !== undefined).toReversed();
  for (const next of calls) {
    const roots = [...next.defaults, ...next.roots].toReversed();
    for (const root of roots) pending.push({ node: root, after: false, helper: next });
  }
}

/** On the enclosing receiver, only a nested class's definition expressions execute here. */
function ownChildren(node: Node, children: Node[]): void {
  if (isClassDeclaration(node) || isClassExpression(node)) {
    for (const expression of definedExpressions(node)) children.push(expression);
    return;
  }
  if (ownsThis(node) || isArrowFunction(node)) return;
  const excluded = unselectedBranch(node);
  node.forEachChild((child) => {
    if (child !== excluded) children.push(child);
  });
  const invoked = eagerBody(node);
  if (invoked !== undefined && isArrowFunction(invoked.parent) && isCallExpression(node)) {
    arrowDefaults(node, invoked.parent, children);
    children.push(invoked);
  }
}

/** A directly called arrow evaluates possible parameter and pattern defaults before its body. */
function arrowDefaults(call: CallExpression, arrow: ArrowFunction, children: Node[]): void {
  if (
    arrow.parameters.every(
      (parameter) => parameter.initializer === undefined && isIdentifier(parameter.name),
    )
  )
    return;
  const { given, unknownFrom } = writtenInputs(call);
  const bindings = metadataArguments(arrow, given, new Map());
  const values = metadataDefaults(arrow, bindings, {
    unknownFrom,
    provesMembers: accessorLiteralArgument,
  });
  children.push(...values);
}

/** Each class's or function's fields, as `instanceFields` reads them once: `null` where none are followed. */
const FIELDS = new WeakMap<
  Constructible,
  WeakMap<Constructible, readonly InstanceField[] | null>
>();

/** The fields of a class's own initializers and constructor. */
function declaredFields(
  declared: ClassLikeDeclaration,
  receiver: ClassLikeDeclaration,
): readonly InstanceField[] | undefined {
  const fields: InstanceField[] = [];
  for (const member of declared.members) {
    if (
      isPropertyDeclaration(member) &&
      member.initializer !== undefined &&
      member.modifiers?.some((modifier) => NO_INSTANCE.has(modifier.kind)) !== true
    ) {
      fields.push(...writtenFields(member.initializer, undefined, member, receiver), {
        keys: [memberName(member.name)],
        value: member.initializer,
      });
    }
  }
  const ctor = constructorOf(declared);
  if (ctor?.body === undefined || !isConstructorDeclaration(ctor)) return fields;
  if (freshReplacement(ctor.body)) return undefined;
  // The class initializes its own fields before the constructor's writes to the instance.
  return [
    ...fields,
    ...parameterDefaultFields(ctor, receiver),
    ...parameterFields(ctor),
    ...writtenFields(ctor.body, ctor, undefined, receiver),
  ];
}

/**
 * The fields of `declared`'s own code — a class's, or a function's a `new` runs; none where its
 * constructor answers a fresh object instead.
 */
export function instanceFields(
  declared: Constructible,
  receiver: Constructible = declared,
): readonly InstanceField[] | undefined {
  const dispatches =
    FIELDS.get(declared) ?? new WeakMap<Constructible, readonly InstanceField[] | null>();
  const known = dispatches.get(receiver);
  if (known !== undefined) return known ?? undefined;
  let fields: readonly InstanceField[] | undefined;
  if (isClassLike(declared))
    fields = declaredFields(declared, isClassLike(receiver) ? receiver : declared);
  else if (declared.body !== undefined && !freshReplacement(declared.body))
    fields = [...parameterDefaultFields(declared), ...writtenFields(declared.body, declared)];
  dispatches.set(receiver, fields ?? null);
  FIELDS.set(declared, dispatches);
  return fields;
}

/** Defaults execute before the body, but a call can supply its own values for their binding sites. */
function parameterDefaultFields(
  ctor: ConstructorLike,
  receiver?: ClassLikeDeclaration,
): readonly InstanceField[] {
  if (
    ctor.parameters.every(
      (parameter) => parameter.initializer === undefined && isIdentifier(parameter.name),
    )
  )
    return [];
  const defaults = metadataDefaults(ctor, new Map(), { unknownFrom: 0 });
  const fields: InstanceField[] = [];
  for (const fromDefault of defaults) {
    for (const field of writtenFields(fromDefault, ctor, undefined, receiver))
      fields.push({ ...field, fromDefault });
  }
  return fields;
}

/** The parameters `ctor` makes fields of, each holding what its parameter is given. */
function parameterFields(ctor: ConstructorDeclaration): readonly InstanceField[] {
  return ctor.parameters.flatMap((parameter) => {
    return isIdentifier(parameter.name) &&
      parameter.modifiers?.some((modifier) => PARAMETER_PROPERTIES.has(modifier.kind)) === true
      ? [{ keys: [parameter.name.text], value: parameter.name, owner: ctor }]
      : [];
  });
}

/** Only a single closed fresh data return excludes every original instance path. */
function freshReplacement(body: Block): boolean {
  const statement = body.statements[0];
  if (
    statement === undefined ||
    body.statements.length !== 1 ||
    !isReturnStatement(statement) ||
    statement.expression === undefined
  )
    return false;
  const value = unwrapped(statement.expression);
  return isObjectLiteralExpression(value) && framedQuietData(value);
}

/** What this initializer or constructor writes or copies onto its own receiver. */
function writtenFields(
  root: Node,
  owner?: ConstructorLike,
  beforeField?: PropertyDeclaration,
  receiver?: ClassLikeDeclaration,
): readonly InstanceField[] {
  const fields: InstanceField[] = [];
  const context = owner === undefined ? {} : { owner };
  const scope = owner?.parent ?? beforeField?.parent;
  const following =
    scope !== undefined && isClassLike(scope)
      ? instanceHelperSites(
          scope,
          (value) => receiverPath(value)?.length === 0,
          beforeField,
          receiver,
        )
      : undefined;
  ownNodes(
    root,
    (node, helper) => {
      for (const field of directFieldWrites(node, owner)) {
        const sources =
          helper === undefined ? [field.value] : helperFieldValues(field.value, helper);
        for (const value of sources) fields.push({ ...context, ...field, value });
      }
    },
    following,
  );
  return fields;
}

function directFieldWrites(node: Node, owner?: ConstructorLike): readonly InstanceField[] {
  if (isBinaryExpression(node) && GIVING.has(node.operatorToken.kind)) return assignedFields(node);
  if (isForOfStatement(node)) return patternFields(node);
  return isCallExpression(node) ? calledFieldWrites(node, owner) : [];
}

/** A collection mutator can store each of its payloads under an unknown member path. */
function calledFieldWrites(
  call: CallExpression,
  owner?: ConstructorLike,
): readonly InstanceField[] {
  const copies = copiedFieldValues(call);
  if (copies.length > 0) return copies.map((value) => ({ keys: [], value }));
  const definitions = definedFieldWrites(call);
  const mutation = definitions.length === 0 ? mutatorCallInputs(call) : undefined;
  if (mutation === undefined) return definitions;
  return mutation.receivers.flatMap((expression) => {
    const receiver = receiverPath(expression);
    const skipRoot =
      receiver?.length === 0 &&
      (mutation.copiesMembers ?? quietInstanceMutator(call, owner, mutation.directMethod));
    if (receiver === undefined || skipRoot) return [];
    const keys = [...receiver, undefined];
    return mutation.values.map((value) => ({ keys, value }));
  });
}

/** A native property definition installs the descriptor's possible data value at its selected key. */
function definedFieldWrites(call: CallExpression): readonly InstanceField[] {
  return nativeMemberDefinitions(call).flatMap(({ receiver, key, descriptor, descriptorPath }) => {
    const path = receiverPath(receiver);
    if (path === undefined) return [];
    const keys = [...path, key];
    const values = selectedValues(descriptor, descriptorPath, call);
    return values.map(({ value }) => ({ keys, value, defined: true }));
  });
}

/** A pattern selects each written field, with the source retained whole where the path is opaque. */
function assignedFields(node: BinaryExpression): readonly InstanceField[] {
  if (assignmentPatternDefault(node)) return [];
  const left = unwrapped(node.left);
  if (isArrayLiteralExpression(left) || isObjectLiteralExpression(left)) return patternFields(node);
  const keys = thisFields(left);
  return keys === undefined ? [] : [{ keys, value: node.right }];
}

/** The instance members an assignment pattern or loop head writes, in target order. */
function patternFields(node: Node): readonly InstanceField[] {
  return patternMemberWrites(node)
    .toSorted((first, second) => first.member.pos - second.member.pos)
    .flatMap(({ member, values }) => {
      const keys = thisFields(member);
      if (keys === undefined) return [];
      const sources = new Set(values.flatMap((source) => patternSourceValues(source, node)));
      return [...sources].map((value) => ({ keys, value }));
    });
}

/** The expressions supplying sources to `Object.assign(this, …)`, including spread inputs. */
export function copiedOntoThis(call: CallExpression): readonly Expression[] {
  return assignSources(call).map((source) =>
    isSpreadElement(source) ? source.expression : source,
  );
}

/** A fixed spread supplies each source; an unread carrier can contain further copied data. */
function copiedFieldValues(call: CallExpression): readonly Expression[] {
  const sources = assignSources(call);
  if (sources.every((source) => !isSpreadElement(source))) return sources;
  const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
  if (!prefix.unknown && prefix.alternatives === undefined) return prefix.values.slice(1);
  return [...possibleCopySources(sources, prefix)];
}

function possibleCopySources(
  sources: readonly Expression[],
  prefix: ReturnType<typeof framedArgumentPrefix>,
): Set<Expression> {
  const possible = new Set(sources.flatMap((source) => possibleCopySource(source)));
  for (const source of prefix.values.slice(1)) possible.add(source);
  for (const source of framedPossibleArguments(prefix)) possible.add(source);
  return possible;
}

function possibleCopySource(source: Expression): readonly Expression[] {
  if (!isSpreadElement(source)) return [source];
  const carrier = source.expression;
  const elements = spreadElements(carrier);
  return framedWrittenArray(carrier, true) === undefined ? [carrier, ...elements] : elements;
}

/** The arguments after `this` in a known `Object.assign` call. */
function assignSources(call: CallExpression): readonly Expression[] {
  const [target] = call.arguments;
  const path = globalPathOf(unwrapped(call.expression))?.join('.');
  if (target === undefined || path !== 'Object.assign') return [];
  if (isSpreadElement(target)) return spreadReceiverCopies(call);
  return receiverPath(target)?.length === 0 ? call.arguments.slice(1) : [];
}

/** Fixed and tentative spread targets can both leave possible copies onto this receiver. */
function spreadReceiverCopies(call: CallExpression): readonly Expression[] {
  const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
  let receiver = prefix.values[0];
  if (receiver === undefined || receiverPath(receiver)?.length !== 0) {
    if (prefix.knownLength !== 0) return [];
    receiver = prefix.alternatives?.find((candidate) => receiverPath(candidate)?.length === 0);
    if (receiver === undefined) return [];
  }
  if (!prefix.unknown && prefix.alternatives === undefined) return prefix.values.slice(1);
  const possible = possibleCopySources(call.arguments, prefix);
  possible.delete(receiver);
  return [...possible];
}

/** The member path `expression` writes of `this`, where it is one: `['box']` of `this.box`. */
export function thisFields(expression: Expression): readonly (string | undefined)[] | undefined {
  const value = unwrapped(expression);
  return isPropertyAccessExpression(value) || isElementAccessExpression(value)
    ? receiverPath(value)
    : undefined;
}

/** Follow members and immutable aliases back to the same lexical receiver, including `this` itself. */
function receiverPath(expression: Expression): readonly (string | undefined)[] | undefined {
  const keys: (string | undefined)[] = [];
  const seen = new Set<Expression>();
  const captures: ReceiverCapture[] = [];
  let value = unwrapped(expression);
  while (value.kind !== SyntaxKind.ThisKeyword) {
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      keys.push(frameMemberName(value));
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) return undefined;
    const initializer = constantInitializer(value);
    if (initializer === undefined || seen.has(initializer)) return undefined;
    seen.add(initializer);
    captures.push({ initializer, suffix: keys.length });
    value = unwrapped(initializer);
  }
  const path = keys.toReversed();
  if (captures.length === 0) return path;
  const scope = receiverScope(expression);
  return scope === receiverScope(value) && !detachedReceiver(path, captures, expression, scope)
    ? path
    : undefined;
}

/** A computed name and a class's base expression use their definition's enclosing receiver. */
function definitionOwner(node: Node): Node | undefined {
  if (
    isHeritageClause(node) &&
    node.token === SyntaxKind.ExtendsKeyword &&
    isClassLike(node.parent)
  )
    return node.parent;
  if (!isComputedPropertyName(node)) return undefined;
  const member = node.parent;
  if (isClassLike(member.parent)) return member.parent;
  return definedExpressions(member).includes(node.expression) ? member : undefined;
}

function receiverScope(node: Node): Node {
  let scope = node.parent;
  while (!isSourceFile(scope)) {
    const definition = definitionOwner(scope);
    if (definition !== undefined) scope = definition.parent;
    else if (ownsThis(scope)) return scope;
    else scope = scope.parent;
  }
  return scope;
}

/** The `super(…)` calls of `ctor`'s own code, each of which hands its base constructor arguments. */
export function superCalls(ctor: ConstructorLike): readonly CallExpression[] {
  const found: CallExpression[] = [];
  if (ctor.body !== undefined)
    ownNodes(ctor.body, (node) => {
      if (isCallExpression(node) && node.expression.kind === SyntaxKind.SuperKeyword)
        found.push(node);
    });
  return found;
}

/** What `declared`'s `extends` may be; none where it extends nothing, as a function does not. */
export function basesOf(declared: Constructible): Bases | undefined {
  if (!isClassLike(declared)) return undefined;
  const clause = declared.heritageClauses?.find((each) => each.token === SyntaxKind.ExtendsKeyword);
  const [base] = clause?.types ?? [];
  if (base === undefined) return undefined;
  if (!isExpressionWithTypeArguments(base)) return { classes: [], constructibles: [], other: true };
  const { values, unresolved } = candidatesOf(base.expression);
  const constructibles = values.filter((value) => isConstructible(value));
  const classes = constructibles.filter((value) => isClassLike(value));
  return { classes, constructibles, other: unresolved || classes.length < values.length };
}
