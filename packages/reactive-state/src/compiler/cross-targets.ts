import {
  type Expression,
  type ImportEqualsDeclaration,
  type ObjectLiteralExpression,
  type NewExpression,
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

import { isAnswering, parametersOf } from './answers.ts';
import { installedArrayWrite } from './array-installed-accessors.ts';
import { boundCallOf } from './bound-calls.ts';
import { literalName, unwrapped } from './bounded.ts';
import { candidatesOf, extendedValues, selectionOf } from './class-candidates.ts';
import { borrowedCallOf, borrowedCallsOf } from './cross-calls.ts';
import {
  constructedDispatch,
  constructedMemberDispatch,
  type DispatchStep,
} from './cross-dispatch-constructions.ts';
import { containedFunctionSources, functionSources } from './cross-functions.ts';
import { prototypeInitializer } from './exported-prototypes.ts';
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
import { readsArguments } from './write-handed-formals.ts';
import { referencesOf } from './write-handed-references.ts';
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
  const pending: DispatchStep[] = roots.map((node) => ({ node, receiver: undefined }));
  const seen = new Map<Node, Set<NewExpression | undefined>>();
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    const { node, receiver } = step;
    const contexts = seen.get(node) ?? new Set<NewExpression | undefined>();
    if (contexts.has(receiver) || isTypeNode(node)) continue;
    seen.set(node, contexts.add(receiver));
    const invoked = invokedDispatch(node, receiver);
    if (invoked === undefined) return true;
    pending.push(...invoked);
    const visit = (child: Node): void => {
      const eager = isFunctionCode(child) ? definedExpressions(child) : [child];
      for (const current of eager) pending.push({ node: current, receiver });
    };
    if (isInstanceField(node)) {
      if (node.initializer !== undefined) visit(node.initializer);
    } else node.forEachChild(visit);
  }
  return false;
}

/** The constructor or callable bodies executed by one invocation. */
function invokedDispatch(
  node: Node,
  receiver: NewExpression | undefined,
): readonly DispatchStep[] | undefined {
  if (isNewExpression(node)) {
    const roots = constructedDispatch(node);
    if (roots === undefined) return undefined;
    const bodies = roots.map((root) => ({ node: root, receiver: node }));
    const constructors = roots.filter(
      (root) => isConstructorDeclaration(root) || isFunctionDeclaration(root),
    );
    if (constructors.length === 0) return bodies;
    return withArgumentCallbacks(bodies, constructors, node.arguments ?? [], receiver);
  }
  if (!isInvocation(node)) return [];
  const callee = unwrapped(calleeOf(node));
  if (isElementAccessExpression(callee) && literalName(callee) === undefined) return undefined;
  return dispatchFunctions(node, callee, receiver);
}

/** An installed method can invoke a callable handed to one of its local or native helpers. */
function dispatchFunctions(
  call: Invocation,
  callee: Expression,
  receiver: NewExpression | undefined,
): readonly DispatchStep[] | undefined {
  const forwarded = isCallExpression(call) ? borrowedCallsOf(call) : [];
  const bound = isCallExpression(call) ? boundCallOf(call) : undefined;
  const targets: readonly Given[] =
    forwarded.length > 0
      ? forwarded.map((entry) => ({ value: entry.source, keys: entry.sourceKeys }))
      : [{ value: bound?.source ?? callee, keys: [] }];
  const functions: DispatchStep[] = [];
  const direct = forwarded.length === 0 && bound === undefined;
  for (const target of targets) {
    const invoked = dispatchTarget(target, direct, receiver);
    if (invoked === undefined) return undefined;
    functions.push(...invoked);
  }
  if (!isCallExpression(call)) return functions;
  return withArgumentCallbacks(
    functions,
    direct ? functions.map((step) => step.node) : [],
    call.arguments,
    receiver,
  );
}

/** Skip only callable inputs untouched by every known implementation. */
function withArgumentCallbacks(
  steps: DispatchStep[],
  targets: readonly Node[],
  args: readonly Expression[],
  receiver: NewExpression | undefined,
): readonly DispatchStep[] | undefined {
  for (const [index, argument] of args.entries()) {
    if (targets.length > 0 && targets.every((fn) => unusedInput(fn, index))) continue;
    const handed = containedFunctionSources(argument);
    if (handed.imports.length > 0) return undefined;
    for (const node of handed.functions)
      steps.push({ node, receiver: isArrowFunction(node) ? receiver : undefined });
  }
  return steps;
}

/** A returned callable, lexical binding or explicitly forwarded target may carry unresolved dispatch. */
function dispatchTarget(
  target: Given,
  direct: boolean,
  receiver: NewExpression | undefined,
): readonly DispatchStep[] | undefined {
  if (isCallExpression(target.value))
    return installedFunctions(target)?.map((node) => ({ node, receiver: undefined }));
  const member = constructedMemberDispatch(target.value, receiver);
  if (member !== null) return member;
  const sources = functionSources(target.value, target.keys);
  if ((!direct || isIdentifier(target.value)) && (sources.opaque || sources.imports.length > 0))
    return undefined;
  return sources.functions.map((node) => {
    return {
      node,
      receiver: isArrowFunction(node) ? receiver : undefined,
    };
  });
}

/** A known source parameter that is never read cannot invoke the function given to it. */
function unusedInput(fn: Node, index: number): boolean {
  if ((!isAnswering(fn) && !isConstructorDeclaration(fn)) || readsArguments(fn)) return false;
  const formals = isConstructorDeclaration(fn) ? fn.parameters : parametersOf(fn);
  const formal =
    formals[index] ?? formals.find((parameter) => parameter.dotDotDotToken !== undefined);
  if (formal === undefined) return true;
  if (!isIdentifier(formal.name)) return false;
  return referencesOf({ declaration: formal, name: formal.name, scope: fn }).length === 0;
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
