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
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { type Candidates, candidatesOf, extendedValues } from './class-candidates.ts';
import { keyOf, thisOwner } from './class-member-entries.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { type HeldMethods, methodsOf, receiverMethods } from './held-methods.ts';
import { answersOf, isInstanceField } from './kept-code.ts';
import { methodBodies } from './method-bodies.ts';
import { unknownMethod } from './method-uncertainty.ts';
import { superMethodsOf } from './super-methods.ts';
import { receiverRoot } from './this-aliases.ts';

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
  const { values, unresolved, branched } = candidatesOf(callee);
  return unresolved || values.length > 1 || branched === true;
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

/** The values a receiver expression may be, with each call of a local function read as its answers. */
function receiverCandidates(value: Node): Candidates {
  const pending = [value];
  const seen = new Set<Node>();
  const values: Node[] = [];
  let unresolved = false;
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    const choices = candidatesOf(each);
    unresolved ||= choices.unresolved;
    for (const found of choices.values) {
      const answers = isCallExpression(found) ? answered(found) : undefined;
      if (answers === undefined) values.push(found);
      else pending.push(...answers);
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

/** Select the objects named by a source expression under the active lexical this binding. */
function receivers(value: Node, context: DispatchContext): readonly Receiver[] {
  const alias = receiverRoot(value, true);
  if (alias !== undefined && context.owner === thisOwner(alias))
    return context.receiver === undefined ? [] : [context.receiver];
  const choices = receiverCandidates(value);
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

/** A source receiver's own or inherited method, including object methods and instance fields. */
export function constructedMemberDispatch(
  callee: Expression,
  context: DispatchContext,
): readonly DispatchStep[] | undefined | null {
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return null;
  const inherited = callee.expression.kind === SyntaxKind.SuperKeyword;
  const values = inherited
    ? [context.home ?? ('unknown' as const)]
    : receivers(callee.expression, context);
  if (values.length === 0) return null;
  const key = isPropertyAccessExpression(callee) ? keyOf(callee.name) : frameMemberName(callee);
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
  const classes = isNewExpression(home) ? candidatesOf(home.expression) : undefined;
  return classes !== undefined && (classes.unresolved || classes.values.length > 1);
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
