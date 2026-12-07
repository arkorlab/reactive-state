import {
  type AccessorDeclaration,
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type PropertyAccessExpression,
  type ElementAccessExpression,
  type NewExpression,
  type ObjectLiteralExpression,
  isObjectLiteralExpression,
  isArrowFunction,
  type Node,
  SyntaxKind,
  isClassDeclaration,
  isCallExpression,
  isClassExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type Candidates, candidatesOf, extendedValues } from './class-candidates.ts';
import { keyOf, thisOwner } from './class-member-entries.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { type HeldMethods, methodsOf, receiverMethods, returnedObject } from './held-methods.ts';
import { answersOf, isInstanceField } from './kept-code.ts';
import { methodBodies } from './method-bodies.ts';
import { unknownMethod } from './method-uncertainty.ts';
import { superMethodsOf } from './super-methods.ts';
import { receiverRoot } from './this-aliases.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { formalsOf, isCallable } from './write-handed-formals.ts';
import { membersGiven } from './write-members.ts';

/** An instance or object, or a class, whose static members a call on the class name selects. */
type Instance = NewExpression | ObjectLiteralExpression | ClassLikeDeclaration;
type Receiver = Instance | 'unknown';

export interface DispatchContext {
  readonly receiver?: Receiver | undefined;
  readonly owner?: Node | undefined;
  readonly home?: Instance | undefined;
  readonly building?: NewExpression | undefined;
}

export interface DispatchStep extends DispatchContext {
  readonly node: Node;
}

export function constructionStep(node: Node, receiver: NewExpression): DispatchStep {
  return {
    node,
    receiver,
    building: receiver,
    home: receiver,
    owner: isInstanceField(node) ? node.parent : node,
  };
}

/**
 * A callee chosen among alternatives, written in place or kept under a name that more than one value
 * is given, may be a branch the walk cannot follow, which may read any input.
 */
export function chosenCallee(callee: Expression): boolean {
  const { values, written, branched } = candidatesOf(callee);
  return written === true || values.length > 1 || branched === true;
}

const COLLECTIONS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);

/** Construction runs instance initializers and constructor code along the possible heritage chains. */
export function constructedDispatch(call: NewExpression): readonly Node[] | undefined {
  if ((call.arguments?.length ?? 0) === 0 && framedNativeConstructor(call.expression, COLLECTIONS))
    return [];
  const choices = candidatesOf(call.expression);
  if (choices.unresolved || choices.values.length === 0) return undefined;
  const pending = [...choices.values];
  const seen = new Set<Node>();
  const found: Node[] = [];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (seen.has(value)) continue;
    seen.add(value);
    if (isFunctionDeclaration(value)) {
      found.push(value);
      continue;
    }
    if (!isClassExpression(value) && !isClassDeclaration(value)) return undefined;
    found.push(
      ...value.members.filter((member) => {
        return (
          (isConstructorDeclaration(member) && member.body !== undefined) || isInstanceField(member)
        );
      }),
    );
    pending.push(...extendedValues(value));
  }
  return found;
}

/** What a call of a local function answers, or nothing where the callee is not one the code shows. */
function answered(call: CallExpression): readonly Expression[] | undefined {
  const sources = functionSources(call.expression);
  if (sources.opaque || sources.imports.length > 0 || sources.functions.length === 0)
    return undefined;
  return sources.functions.flatMap((fn) => answersOf(fn));
}

/**
 * Whether what a factory answers may differ from what its declaration shows: a parameter with a
 * default that the call supplies, or a name that a write gives a member `key`, which is the one a
 * lookup of `key` would read.
 */
function answerChanged(answer: Expression, call: CallExpression, key: string | undefined): boolean {
  const name = unwrapped(answer);
  if (!isIdentifier(name)) return false;
  const declared = declaringOf(name)?.variable;
  if (declared !== undefined && isParameterDeclaration(declared)) {
    const owner = declared.parent;
    const at = isCallable(owner) ? formalsOf(owner).indexOf(declared) : -1;
    const supplied =
      at < 0 ||
      call.arguments.length > at ||
      call.arguments.some((argument) => isSpreadElement(argument));
    return declared.initializer !== undefined && supplied;
  }
  return (
    key !== undefined &&
    membersGiven(name).some(({ path }) => path[0] === undefined || path[0] === key)
  );
}

/**
 * The values a receiver expression may be, with each call of a local function read as its answers;
 * `key` is the member the receiver is read for, where the code names it.
 */
function receiverCandidates(value: Node, key?: string): Candidates {
  const pending = [value];
  const seen = new Set<Node>();
  const values: Node[] = [];
  let unresolved = false;
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    const choices = candidatesOf(each);
    unresolved ||= choices.written === true;
    for (const found of choices.values) {
      const call = isCallExpression(found) ? found : undefined;
      const answers = call === undefined ? undefined : answered(call);
      if (call === undefined || answers === undefined) {
        values.push(found);
        continue;
      }
      unresolved ||= answers.some((answer) => answerChanged(answer, call, key));
      pending.push(...answers);
    }
  }
  return { values, unresolved };
}

function isClassValue(node: Node): node is ClassLikeDeclaration {
  return isClassDeclaration(node) || isClassExpression(node);
}

/** What `this` selects from: the static members of a class, otherwise the methods of an instance or object. */
function homeMethods(home: Instance): HeldMethods {
  return isClassValue(home) ? receiverMethods(home, true) : methodsOf(home);
}

/**
 * Select the objects named by a source expression under the active lexical this binding; `key` is the
 * member they are read for, where the code names it.
 */
function receivers(value: Node, context: DispatchContext, key?: string): readonly Receiver[] {
  const alias = receiverRoot(value, true);
  if (alias !== undefined && context.owner === thisOwner(alias))
    return context.receiver === undefined ? [] : [context.receiver];
  const choices = receiverCandidates(value, key);
  const known = choices.values.filter(
    (each): each is Instance =>
      isNewExpression(each) || isObjectLiteralExpression(each) || isClassValue(each),
  );
  if (known.length === 0) return [];
  return choices.unresolved || known.length !== choices.values.length
    ? [...known, 'unknown']
    : known;
}

/** A supplied receiver is observed by ordinary functions; arrow methods retain their installed receiver. */
export function forwardedSteps(
  steps: readonly DispatchStep[],
  explicit: Node | undefined,
  context: DispatchContext,
): DispatchStep[] {
  const possible = explicit === undefined ? [] : receivers(explicit, context);
  const actual: readonly Receiver[] = possible.length > 0 ? possible : ['unknown'];
  return steps.flatMap((step) => {
    if (isArrowFunction(step.node)) return [step];
    return actual.map((receiver) => {
      return {
        ...step,
        receiver,
        owner: step.node,
        building: context.building,
      };
    });
  });
}

/**
 * The steps that run the accessors an access of a member may reach, each with the object the member
 * is read or assigned of as its `this`; where the code does not show that object, the accessor runs
 * without one.
 */
export function accessorSteps(
  access: PropertyAccessExpression | ElementAccessExpression,
  accessors: readonly AccessorDeclaration[],
  context: DispatchContext,
): DispatchStep[] {
  const objects = receivers(access.expression, context);
  return accessors.flatMap((node): DispatchStep[] => {
    if (objects.length === 0) return [{ node }];
    return objects.map((receiver) => {
      return {
        node,
        receiver,
        owner: node,
        building: context.building,
        home: receiver === 'unknown' ? undefined : receiver,
      };
    });
  });
}

function constructionCanReplace(instance: NewExpression, key: string): boolean {
  const roots = constructedDispatch(instance);
  return (
    roots === undefined ||
    roots.some((root) => {
      if (isInstanceField(root)) {
        const name = keyOf(root.name);
        return name === undefined || name === key;
      }
      return answersOf(root).some((answer) => answer.kind !== SyntaxKind.ThisKeyword);
    })
  );
}

/**
 * Whether a constructor of the class or a base may answer an object other than the instance, and
 * `methodsOf` does not follow it: it follows only the one unconditional literal that the constructed
 * class itself returns.
 */
function replacedInstance(instance: NewExpression): boolean {
  const classes = new Set(candidatesOf(instance.expression).values);
  return (constructedDispatch(instance) ?? []).some((root) => {
    if (!isConstructorDeclaration(root)) return false;
    if (answersOf(root).every((answer) => unwrapped(answer).kind === SyntaxKind.ThisKeyword))
      return false;
    const declared = root.parent;
    return (
      !isClassValue(declared) || !classes.has(declared) || returnedObject(declared) === undefined
    );
  });
}

/**
 * The member read a name that is declared once stands for, `run` of `const run = new Reader().run`,
 * which a call of the name runs; the expression itself where it stands for anything else.
 */
function aliasedMember(callee: Expression): Expression {
  if (!isIdentifier(callee)) return callee;
  const declared = declaringOf(callee)?.variable;
  if (declared === undefined || !isVariableDeclaration(declared) || !isIdentifier(declared.name))
    return callee;
  const initial = declared.initializer === undefined ? undefined : unwrapped(declared.initializer);
  return initial !== undefined &&
    (isPropertyAccessExpression(initial) || isElementAccessExpression(initial)) &&
    assignedTo(declared).length === 0
    ? initial
    : callee;
}

/** A source receiver's own or inherited method, including object methods and instance fields. */
export function constructedMemberDispatch(
  name: Expression,
  context: DispatchContext,
): readonly DispatchStep[] | undefined | null {
  const callee = aliasedMember(name);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return null;
  const inherited = callee.expression.kind === SyntaxKind.SuperKeyword;
  const key = isPropertyAccessExpression(callee) ? keyOf(callee.name) : frameMemberName(callee);
  const values = inherited
    ? [context.home ?? ('unknown' as const)]
    : receivers(callee.expression, context, key);
  if (values.length === 0) return null;
  if (key === undefined) return undefined;
  const found: DispatchStep[] = [];
  for (const value of values) {
    if (value === 'unknown') return undefined;
    const steps = selectedSteps(value, key, callee, {
      ...context,
      receiver: inherited ? context.receiver : value,
    });
    if (steps === undefined) return undefined;
    found.push(...steps);
  }
  return found;
}

/** Whether a member of `home` stays unread: one a running construction may replace, or of several classes. */
function unreadHome(
  home: Instance,
  key: string,
  callee: PropertyAccessExpression | ElementAccessExpression,
  context: DispatchContext,
): boolean {
  const early = context.building;
  if (
    early !== undefined &&
    Object.is(early, home) &&
    callee.expression.kind !== SyntaxKind.SuperKeyword &&
    constructionCanReplace(early, key)
  )
    return true;
  if (!isNewExpression(home)) return false;
  const classes = candidatesOf(home.expression);
  return classes.unresolved || classes.values.length > 1 || replacedInstance(home);
}

function selectedSteps(
  home: Instance,
  key: string,
  callee: PropertyAccessExpression | ElementAccessExpression,
  context: DispatchContext,
): DispatchStep[] | undefined {
  if (unreadHome(home, key, callee, context)) return undefined;
  const methods = homeMethods(home);
  const found: DispatchStep[] = [];
  const lookups = superMethodsOf(methods, callee) ?? [methods];
  for (const lookup of lookups) {
    const method = lookup.get(key);
    if (method === undefined && isClassValue(home)) continue;
    if (method === undefined || unknownMethod(lookup, key)) return undefined;
    for (const node of methodBodies(method))
      found.push({
        node,
        receiver: context.receiver,
        home,
        building: context.building,
        owner: isArrowFunction(node) ? thisOwner(node) : node,
      });
  }
  return found;
}
