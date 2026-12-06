import {
  type CallExpression,
  type Expression,
  type ImportEqualsDeclaration,
  type ObjectLiteralExpression,
  type NewExpression,
  type TaggedTemplateExpression,
  isConstructorDeclaration,
  isArrowFunction,
  isArrayLiteralExpression,
  isArrayBindingPattern,
  isBindingElement,
  isAwaitExpression,
  isModuleBlock,
  isClassDeclaration,
  isClassExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isFunctionDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isGetAccessorDeclaration,
  isSetAccessorDeclaration,
  isMethodDeclaration,
  isNewExpression,
  isSpreadAssignment,
  isTypeNode,
  isVariableDeclaration,
  isPropertyAccessExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { installedArrayWrite } from './array-installed-accessors.ts';
import { boundCallOf } from './bound-calls.ts';
import { literalName, unwrapped } from './bounded.ts';
import { candidatesOf, extendedValues, selectionOf } from './class-candidates.ts';
import { accessorsRead } from './cross-accessor-reads.ts';
import { type BorrowedCall, borrowedCallOf, borrowedCallsOf } from './cross-calls.ts';
import { dispatchArgumentFunctions, substitutionFunctions } from './cross-dispatch-arguments.ts';
import {
  accessorSteps,
  chosenCallee,
  constructedDispatch,
  constructedMemberDispatch,
  type DispatchStep,
  type DispatchContext,
  constructionStep,
  forwardedSteps,
} from './cross-dispatch-constructions.ts';
import { functionSources } from './cross-functions.ts';
import { prototypeInitializer } from './exported-prototypes.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { prototypeApisUnexposed } from './framed-prototype-apis.ts';
import { definedExpressions } from './held-class-methods.ts';
import { answersOf, isFunctionCode, isInstanceField, targetsOf } from './kept-code.ts';
import { calleeOf, type Invocation, isInvocation } from './method-invocations.ts';
import { lentValues } from './native-prototype-lending.ts';
import { bindingIdentifiers } from './scope.ts';
import {
  assignedTo,
  declaredAt,
  declaringOf,
  type Given,
  memberName,
  type Variable,
} from './write-declarations.ts';
import { isCallable, listedParameters } from './write-handed-formals.ts';
import { importAliasOf } from './write-import-aliases.ts';
import { definesOwnData, membersGiven, prototypesGiven } from './write-members.ts';
import { methodOf, writtenArgumentBy } from './written.ts';

/** The prototypes an array and an object written there inherit, which a module may lend `then`. */
const ARRAY_PROTOTYPES: readonly string[] = ['Array.prototype', 'Object.prototype'];
const OBJECT_PROTOTYPES: readonly string[] = ['Object.prototype'];

const BIND_NAMESPACES = new Set(['Function', 'Object', 'Reflect']);
const OWN_DEFINITIONS = new Set([
  'Object.defineProperties',
  'Object.defineProperty',
  'Reflect.defineProperty',
]);

/**
 * A source class whose ordinary static-field replacement invokes no accessor: none of its own, nor
 * of any base its `extends` may name, through aliases and binding replacements; a base the code
 * does not show to be a source class may hold one.
 */
function plainConstructor(node: Node): boolean {
  const pending: Node[] = [node];
  const seen = new Set<Node>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (seen.has(at)) continue;
    seen.add(at);
    if (
      (!isClassDeclaration(at) && !isClassExpression(at)) ||
      at.members.some(
        (member) => isGetAccessorDeclaration(member) || isSetAccessorDeclaration(member),
      )
    )
      return false;
    pending.push(...extendedValues(at));
  }
  return true;
}

/** A declaration's fresh shell remains its binding value only without visible replacements. */
function freshDeclaration(node: Node): boolean {
  if (isFunctionDeclaration(node)) return assignedTo(node).length === 0;
  return plainConstructor(node) && (!isClassDeclaration(node) || assignedTo(node).length === 0);
}

/** The invoked receiver method, past its native call/apply wrapper. */
function dispatchedMethod(call: Invocation): string | undefined {
  const borrowed = isCallExpression(call) ? borrowedCallOf(call) : undefined;
  if (borrowed === undefined) {
    return methodOf(call);
  }
  const source = unwrapped(borrowed.source);
  if (isPropertyAccessExpression(source)) {
    return source.name.text;
  }
  return isElementAccessExpression(source) ? literalName(source) : undefined;
}

/** Unresolved member dispatch keeps the installation's earlier conservative receiver fallback. */
function unresolvedMemberInvocation(roots: readonly Node[]): boolean {
  const pending: DispatchStep[] = roots.map((node) => ({ node }));
  const seen = new Map<Node, DispatchContext[]>();
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    const { node } = step;
    const current = step;
    const contexts = seen.get(node) ?? [];
    if (isTypeNode(node) || contexts.some((previous) => sameDispatchContext(previous, current)))
      continue;
    contexts.push(current);
    seen.set(node, contexts);
    const invoked = invokedDispatch(node, current);
    if (invoked === undefined) return true;
    pending.push(...invoked);
    if (isPropertyAccessExpression(node) || isElementAccessExpression(node))
      pending.push(...accessorSteps(node, accessorsRead(node), current));
    const visit = (child: Node): void => {
      const eager = isFunctionCode(child) ? definedExpressions(child) : [child];
      for (const expression of eager) pending.push({ ...current, node: expression });
    };
    visitExecutedChildren(node, visit);
  }
  return false;
}

/** Construction and invocation evaluate parameter bindings and bodies after their headers were defined. */
function visitExecutedChildren(node: Node, visit: (child: Node) => void): void {
  if (isInstanceField(node)) {
    if (node.initializer !== undefined) visit(node.initializer);
    return;
  }
  if (!isCallable(node)) {
    node.forEachChild(visit);
    return;
  }
  for (const formal of listedParameters(node)) {
    visit(formal.name);
    if (formal.initializer !== undefined) visit(formal.initializer);
  }
  if (node.body !== undefined) visit(node.body);
}

function sameDispatchContext(left: DispatchContext, right: DispatchContext): boolean {
  return (
    left.receiver === right.receiver &&
    left.owner === right.owner &&
    left.building === right.building &&
    left.home === right.home
  );
}

/** The constructor or callable bodies executed by one invocation. */
function invokedDispatch(
  node: Node,
  context: DispatchContext,
): readonly DispatchStep[] | undefined {
  if (isNewExpression(node)) {
    const roots = constructedDispatch(node);
    if (roots === undefined) return undefined;
    const bodies = roots.map((root) => constructionStep(root, node));
    const constructors = roots.filter(
      (root) => isConstructorDeclaration(root) || isFunctionDeclaration(root),
    );
    if (constructors.length === 0) return bodies;
    return withArgumentCallbacks(bodies, constructors, node, context);
  }
  if (!isInvocation(node)) return [];
  const callee = unwrapped(calleeOf(node));
  if (isElementAccessExpression(callee) && literalName(callee) === undefined) return undefined;
  return dispatchFunctions(node, callee, context);
}

/** An installed method can invoke a callable handed to one of its local or native helpers. */
function dispatchFunctions(
  call: Invocation,
  callee: Expression,
  context: DispatchContext,
): readonly DispatchStep[] | undefined {
  const forwarded = isCallExpression(call) ? borrowedCallsOf(call) : [];
  const bound = isCallExpression(call) ? boundCallOf(call) : undefined;
  const direct = forwarded.length === 0 && bound === undefined;
  const found =
    forwarded.length > 0
      ? forwardedTargets(forwarded, context)
      : directOrBoundSteps(callee, bound, context);
  if (found === undefined) return undefined;
  const functions = [...found];
  if (!isCallExpression(call)) return withSubstitutionCallbacks(functions, call, context);
  const known = direct && !chosenCallee(callee);
  const targets = known ? functions.map((step) => step.node) : [];
  const read = withArgumentCallbacks(functions, targets, call, context);
  // The arguments a bind wrapper keeps ahead of the call are inputs of the helper it wraps as well.
  return read === undefined || bound === undefined
    ? read
    : withArgumentCallbacks(functions, [], bound.binding, context);
}

/** The steps of each source function a native `call` or `apply` runs, on the receiver it names. */
function forwardedTargets(
  forwarded: readonly BorrowedCall[],
  context: DispatchContext,
): DispatchStep[] | undefined {
  const functions: DispatchStep[] = [];
  for (const entry of forwarded) {
    const steps = dispatchTarget({ value: entry.source, keys: entry.sourceKeys }, false, context);
    if (steps === undefined) return undefined;
    const receiver = selectionOf({ value: entry.receiver, keys: entry.receiverKeys });
    functions.push(...forwardedSteps(steps, receiver, context));
  }
  return functions;
}

function directOrBoundSteps(
  callee: Expression,
  bound: ReturnType<typeof boundCallOf>,
  context: DispatchContext,
): readonly DispatchStep[] | undefined {
  const steps = dispatchTarget(
    { value: bound?.source ?? callee, keys: [] },
    bound === undefined,
    context,
  );
  if (steps === undefined || bound === undefined) return steps;
  return forwardedSteps(steps, framedArgumentPrefix(bound.binding).values[0], context);
}

/** A template tag may call any callable among its substitutions. */
function withSubstitutionCallbacks(
  steps: DispatchStep[],
  tag: TaggedTemplateExpression,
  context: DispatchContext,
): readonly DispatchStep[] | undefined {
  const functions = substitutionFunctions(tag, installedFunctions, context);
  if (functions === undefined) return undefined;
  return [...steps, ...functions];
}

/** Skip only callable inputs untouched by every known implementation. */
function withArgumentCallbacks(
  steps: DispatchStep[],
  targets: readonly Node[],
  call: CallExpression | NewExpression,
  context: DispatchContext,
): readonly DispatchStep[] | undefined {
  const functions = dispatchArgumentFunctions(call, targets, installedFunctions, context);
  if (functions === undefined) return undefined;
  steps.push(...functions);
  return steps;
}

/** A returned callable, lexical binding or explicitly forwarded target may carry unresolved dispatch. */
function dispatchTarget(
  target: Given,
  direct: boolean,
  context: DispatchContext,
): readonly DispatchStep[] | undefined {
  if (isCallExpression(target.value))
    return installedFunctions(target)?.map((node) => ({ node, receiver: undefined }));
  const member = constructedMemberDispatch(target.value, context);
  if (member === undefined) return undefined;
  const sources = functionSources(target.value, target.keys);
  if (member !== null) return [...member, ...stepsOf(sources.functions, context)];
  if ((!direct || isIdentifier(target.value)) && (sources.opaque || sources.imports.length > 0))
    return undefined;
  return stepsOf(sources.functions, context);
}

/** The steps for functions a member's writes may have given it; an arrow keeps the installed receiver. */
function stepsOf(functions: readonly Node[], context: DispatchContext): DispatchStep[] {
  return functions.map((node) => (isArrowFunction(node) ? { ...context, node } : { node }));
}

/** Every known local function selected by an installed value or a factory callee. */
function localFunctions(sources: ReturnType<typeof functionSources>): readonly Node[] | undefined {
  return sources.opaque || sources.imports.length > 0 || sources.functions.length === 0
    ? undefined
    : sources.functions;
}

/** Follow only the callables an installed expression can return, including source-written factories. */
function installedFunctions(member: Given): readonly Node[] | undefined {
  const method = selectionOf(member);
  if (method === undefined) return localFunctions(functionSources(member.value, member.keys));
  const pending = [method];
  const seen = new Set<Node>();
  const functions = new Set<Node>();
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (seen.has(value)) continue;
    seen.add(value);
    const factory = isCallExpression(value) ? value : undefined;
    const sources = localFunctions(functionSources(factory?.expression ?? value));
    if (sources === undefined) return undefined;
    for (const fn of sources) {
      if (factory === undefined) functions.add(fn);
      else pending.push(...answersOf(fn));
    }
  }
  return functions.size === 0 ? undefined : [...functions];
}

/** A closed native bound definition installs its member without dispatching that same member. */
function closedBoundDefinition(operation: Invocation, member: Given): boolean {
  if (!isCallExpression(operation)) return false;
  const bound = boundCallOf(operation);
  if (bound === undefined) return false;
  const selected = installedFunctions(member);
  return (
    framedQuietSource(operation.expression) === bound.binding &&
    prototypeApisUnexposed(bound.binding, [bound.source], BIND_NAMESPACES) &&
    selected !== undefined &&
    !unresolvedMemberInvocation(selected) &&
    unchangedNativeBind(bound.source, bound.binding, OWN_DEFINITIONS)
  );
}

/** An invoked receiver method may use its written replacement, except for native data definitions. */
function invokesAssignedMethod(name: Expression, operation: Node): boolean {
  if (!isIdentifier(name) || !isInvocation(operation) || definesOwnData(operation)) return false;
  const method = dispatchedMethod(operation);
  return membersGiven(name).some((member) => {
    const { definedAt, path } = member;
    return (
      path.length === 1 &&
      (method === undefined || path[0] === undefined || path[0] === method) &&
      (definedAt !== operation || !closedBoundDefinition(operation, member))
    );
  });
}

/** Whether every value the code gives a lexical name is a fresh container. */
function freshValue(value: Expression, seen: Set<Node>, operation: Node): boolean {
  let at = unwrapped(value);
  let awaited = false;
  while (isAwaitExpression(at)) {
    awaited = true;
    at = unwrapped(at.expression);
  }
  const literal = freshLiteral(at, operation, awaited);
  if (literal !== undefined) {
    return literal;
  }
  if (!isIdentifier(at)) {
    return !awaited && !isInvocation(operation) && plainConstructor(at);
  }
  if (awaited || !laterPrototypesFree(at, new Set())) {
    return false;
  }
  const declared = declaringOf(at);
  if (!isInvocation(operation) && declared?.own !== undefined && freshDeclaration(declared.own)) {
    return true;
  }
  if (invokesAssignedMethod(at, operation)) return false;
  const alias = declared?.alias;
  if (alias !== undefined) {
    const values = seen.has(alias) ? [] : localAliasValues(alias);
    const following = new Set([...seen, alias]);
    return values.length > 0 && values.every((each) => freshValue(each, following, operation));
  }
  const variable = declared?.variable;
  return variable !== undefined && freshVariable(at, variable, seen, operation);
}

/**
 * Whether a directly written container creates a fresh receiver shell: awaited, of no `then` of
 * its own nor one a module lends it through a native prototype (`lentValues`).
 */
function freshLiteral(value: Expression, operation: Node, awaited: boolean): boolean | undefined {
  if (isArrayLiteralExpression(value)) {
    return !awaited || lentValues(value, ARRAY_PROTOTYPES, 'then').length === 0;
  }
  if (isObjectLiteralExpression(value)) {
    const prototype = prototypeInitializer(value);
    return (
      (!isInvocation(operation) || definesOwnData(operation)) &&
      (!awaited || nonThenable(value)) &&
      !value.properties.some((member) => {
        return (
          isMethodDeclaration(member) ||
          isGetAccessorDeclaration(member) ||
          isSetAccessorDeclaration(member)
        );
      }) &&
      (prototype === undefined || accessorFree(prototype, new Set()))
    );
  }
  return undefined;
}

/**
 * Whether a prototype `given` holds no accessor an assignment would run: `null`, or an object
 * literal of none and of such a prototype — written there or given it later — through the
 * constants and replacements a name is given; another value, a call's answer, may hold one.
 */
function accessorFree(given: Expression, seen: Set<Node>): boolean {
  const { values, unresolved } = candidatesOf(given);
  return (
    !unresolved &&
    values.every((each) => {
      if (seen.has(each)) return true;
      seen.add(each);
      if (each.kind === SyntaxKind.NullKeyword) return true;
      if (
        !isObjectLiteralExpression(each) ||
        each.properties.some(
          (member) => isGetAccessorDeclaration(member) || isSetAccessorDeclaration(member),
        )
      )
        return false;
      const prototype = prototypeInitializer(each);
      const declared = each.parent;
      return (
        (prototype === undefined || accessorFree(prototype, seen)) &&
        (!isVariableDeclaration(declared) ||
          !isIdentifier(declared.name) ||
          laterPrototypesFree(declared.name, seen))
      );
    })
  );
}

/**
 * Whether each prototype the code gives what `name` names after it is declared holds no accessor:
 * `Object.setPrototypeOf(name, base)`, `name.__proto__ = base` (`prototypesGiven`).
 */
function laterPrototypesFree(name: Expression, seen: Set<Node>): boolean {
  return (
    !isIdentifier(name) ||
    prototypesGiven(name).every(({ keys, value }) => keys.length === 0 && accessorFree(value, seen))
  );
}

/** An awaited literal cannot assimilate a source-written thenable or an unknown prototype. */
function nonThenable(value: ObjectLiteralExpression): boolean {
  return (
    value.properties.every((member) => {
      const key = isSpreadAssignment(member) ? undefined : memberName(member.name);
      return (
        !isSpreadAssignment(member) && key !== undefined && key !== 'then' && key !== '__proto__'
      );
    }) && lentValues(value, OBJECT_PROTOTYPES, 'then').length === 0
  );
}

/** A direct alias to a local namespace's source-written holder; unresolved paths prove nothing. */
function localAliasValues(alias: ImportEqualsDeclaration): readonly Expression[] {
  const reference = importAliasOf(alias, [], new Map());
  const [key] = reference?.path ?? [];
  if (
    key === undefined ||
    reference?.path.length !== 1 ||
    membersGiven(reference.name).length > 0
  ) {
    return [];
  }
  const namespaces = declaringOf(reference.name)?.namespaces ?? [];
  return namespaces.flatMap((namespace) => {
    const body = namespace.body;
    const variable =
      body !== undefined && isModuleBlock(body) ? declaredAt(body, key)?.variable : undefined;
    if (variable?.initializer === undefined || !isIdentifier(variable.name)) {
      return [];
    }
    return [variable.name];
  });
}

/** A rest binding creates its own shell, whereas nested member selections retain their referents. */
function restCopy(name: Expression, variable: Variable, operation: Node): boolean {
  const bound = isIdentifier(name)
    ? bindingIdentifiers(variable.name).find((each) => each.text === name.text)
    : undefined;
  const element = bound?.parent;
  return (
    element !== undefined &&
    isBindingElement(element) &&
    element.name === bound &&
    element.dotDotDotToken !== undefined &&
    (!isInvocation(operation) || isArrayBindingPattern(element.parent))
  );
}

/** Every value given a lexical variable, including assignments after a fresh rest declaration. */
function freshVariable(
  name: Expression,
  variable: Variable,
  seen: Set<Node>,
  operation: Node,
): boolean {
  if (seen.has(variable)) {
    return false;
  }
  const copied = restCopy(name, variable, operation);
  if (!copied && !isIdentifier(variable.name)) {
    return false;
  }
  const following = new Set([...seen, variable]);
  const initial = copied ? undefined : variable.initializer;
  const values = [
    ...(initial === undefined ? [] : [{ value: initial, keys: [] }]),
    ...assignedTo(variable, isIdentifier(name) ? name : undefined),
  ];
  return (
    (copied || values.length > 0) &&
    values.every(
      ({ value: given, keys }) => keys.length === 0 && freshValue(given, following, operation),
    )
  );
}

/** What a binding assignment changes of an object: its receiver, never the local binding itself. */
function assignmentReceiver(target: Node): Expression | undefined {
  if (!isExpression(target)) {
    return undefined;
  }
  const at = unwrapped(target);
  return isPropertyAccessExpression(at) || isElementAccessExpression(at)
    ? at.expression
    : undefined;
}

/**
 * Reference receivers an operation changes. Assignment patterns select their receivers, whereas
 * calls mutate the receiver itself, never each value a newly written array or object holds. A
 * shallow copy keeps its members' references: `copied.box.viewer = id` still changes `box`.
 */
export function changedReferences(node: Node, written: Node | undefined): readonly Expression[] {
  const direct = written === undefined ? [] : [written];
  const assigned = isInvocation(node)
    ? direct
    : direct
        .flatMap((target) => targetsOf(unwrappedTarget(target)))
        .flatMap((target) => {
          const receiver = assignmentReceiver(target);
          return receiver === undefined ? [] : [receiver];
        });
  return [...assigned, ...writtenArgumentBy(node)].flatMap((target) => {
    return isExpression(target) &&
      (!freshValue(target, new Set(), node) || installedArrayWrite(target, node))
      ? [target]
      : [];
  });
}

/** An expression target past its parentheses and type assertions; another node as it stands. */
function unwrappedTarget(node: Node): Node {
  return isExpression(node) ? unwrapped(node) : node;
}
