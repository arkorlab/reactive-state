import {
  type CallExpression,
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  type Identifier,
  isAwaitExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isConstructorDeclaration,
  isExpressionWithTypeArguments,
  isElementAccessExpression,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { keyOf, memberEntries, ownsThis } from './class-member-entries.ts';
import { opaqueTable, receiverAlternatives, replacementsOf } from './constructor-replacements.ts';
import { frameMemberName } from './framed-bindings.ts';
import { declarationOf, type Declared, initializerOf } from './framed.ts';
import { constructorCallables, definedExpressions } from './held-class-methods.ts';
import { objectMethods } from './held-object-methods.ts';
import { answersOf, targetsOf } from './kept-code.ts';
import { methodBodies, withBodies } from './method-bodies.ts';
import { deferredBody } from './method-deferred.ts';
import { calleeOf, isInvocation } from './method-invocations.ts';
import { combinedUncertainty, uncertainMethods, unknownMethod } from './method-uncertainty.ts';
import { MethodWalk } from './method-walk.ts';
import { privateGetterWrites, returnedGetterArrows } from './private-getter-writes.ts';
import { nestedMethodWrites, type ThisWriting } from './receiver-method-writes.ts';
import { combinedSuperMethods, rememberSuperMethods } from './super-methods.ts';
import { receiverOf, receiverWrite } from './this-aliases.ts';
import { consumedStream, type StreamReceiver } from './written-streams.ts';

/** A source receiver's possible function bodies, including lexical alias alternatives. */
export type HeldMethods = ReadonlyMap<string, Node | readonly Node[]>;

/**
 * The methods of what a name a module holds once is, where the code writes them, of which a call
 * writes through `this` into what the module keeps between calls (`settled.ts`): `counter.bump()` of
 * `const counter = { n: 0, bump() { return ++this.n; } }`.
 */

/** The logical operators whose result may be either operand: `&&`, `||`, `??`. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** What one walk over a held value gathers: the source methods of each value it may be. */
interface Collecting {
  readonly base: BaseReading | undefined;
  readonly candidates: HeldMethods[];
  readonly seen: Set<Node>;
}

/**
 * The candidate method bodies `this` is what `name` holds of, by their names, where the code writes
 * them: of the object it is declared of, `const counter = { bump() { … } }`; of a class it is made
 * of there, `new Counter()`; of every object or instance a function of the module answers across
 * its return paths and branches, `const counter = makeCounter()` (`collectAnswered`); of the branches
 * of a conditional or a logical operand it holds; of a class it is, its own, `static`. None of
 * another. `name` may be such a value as written, `new Counter()` of `export default new Counter()`.
 */
export function methodsOf(name: Expression, base?: BaseReading): HeldMethods {
  const collecting: Collecting = { base, candidates: [], seen: new Set() };
  collectMethods(name, collecting);
  const { candidates } = collecting;
  const [only] = candidates;
  return only !== undefined && candidates.length === 1 ? only : unionMethods(candidates);
}

/** Collects the source methods of every value `node` may hold, through aliases and branches. */
function collectMethods(node: Expression, collecting: Collecting): void {
  const value = unwrapped(node);
  if (collecting.seen.has(value)) return;
  collecting.seen.add(value);
  if (isIdentifier(value)) {
    collectIdentifier(value, collecting);
  } else if (isConditionalExpression(value)) {
    collectMethods(value.whenTrue, collecting);
    collectMethods(value.whenFalse, collecting);
  } else if (isBinaryExpression(value) && EITHER.has(value.operatorToken.kind)) {
    collectMethods(value.left, collecting);
    collectMethods(value.right, collecting);
  } else if (isCallExpression(value)) {
    collectAnswered(value, collecting);
  } else {
    const made = instanceMethods(value, collecting.base);
    if (made !== undefined) collecting.candidates.push(made);
    else if (isClassExpression(value)) {
      collecting.candidates.push(receiverMethods(value, true, collecting.base));
    }
  }
}

/** A class a name declares gives its statics; any other name is followed to what it holds. */
function collectIdentifier(name: Identifier, collecting: Collecting): void {
  const declared = declarationOf(name);
  if (declared !== undefined && isClassDeclaration(declared)) {
    collecting.candidates.push(receiverMethods(declared, true, collecting.base));
    return;
  }
  const initializer = initializerOf(name);
  if (initializer !== undefined) collectMethods(initializer, collecting);
}

/**
 * One map of the alternatives, wherever the candidates differ: every body a name may hold, each
 * once, so that alternatives which share a body, as a constructor's prototype alternative shares
 * those of the table it extends, do not double the list at every constructor of a chain.
 */
function unionMethods(candidates: readonly HeldMethods[]): HeldMethods {
  const methods = new Map<string, readonly Node[]>();
  for (const candidate of candidates) {
    for (const [key, method] of candidate) {
      methods.set(key, withBodies(methods.get(key), method));
    }
  }
  combinedUncertainty(methods, candidates);
  combinedSuperMethods(methods, candidates);
  return methods;
}

/** A held initializer through lexical receiver aliases, with cycles left unknown. */
function heldValue(name: Expression): Expression | undefined {
  const seen = new Set<Expression>();
  let value = unwrapped(name);
  while (!seen.has(value)) {
    seen.add(value);
    if (!isIdentifier(value)) {
      return value;
    }
    const initializer = initializerOf(value);
    if (initializer === undefined) {
      return value;
    }
    value = unwrapped(initializer);
  }
  return undefined;
}

/**
 * The methods of what `value` makes, where the code writes it: an object, `{ bump() { … } }`, or an
 * instance of a class of the module's, `new Counter()` or `new (class { … })()`; none of another
 * value.
 */
function instanceMethods(value: Expression, base?: BaseReading): HeldMethods | undefined {
  if (isObjectLiteralExpression(value)) {
    return objectMethods(value);
  }
  if (!isNewExpression(value)) {
    return undefined;
  }
  const made = unwrapped(value.expression);
  return isIdentifier(made) || isClassExpression(made) ? madeMethods(made, base) : new Map();
}

/**
 * The methods of an instance of the class `name` names, where the code declares it
 * (`constructorOf`): its own and its bases', or those of the object its constructor answers
 * instead. None of a class the code does not declare.
 */
export function madeMethods(
  name: Identifier | ClassLikeDeclaration,
  base?: BaseReading,
): HeldMethods {
  const declaredClass = isIdentifier(name) ? constructorOf(name) : name;
  if (declaredClass === undefined) {
    return new Map();
  }
  const classes = baseClasses(declaredClass, base);
  return returnedInstanceMethods(classes) ?? methodsForClasses(classes, false);
}

/** The effective returned object after derived fields and constructor-installed methods run. */
export function returnedInstanceMethods(
  classes: readonly ClassLikeDeclaration[],
  inheritedOnly = false,
): HeldMethods | undefined {
  const derivedFirst = [...classes.entries()].toReversed();
  for (const [index, declaring] of derivedFirst) {
    const replacement = returnedObject(declaring);
    if (replacement === undefined) continue;
    const source = objectMethods(replacement);
    if (index === classes.length - 1) return inheritedOnly ? undefined : source;
    let effective = source;
    const descendants = classes.slice(index + 1);
    for (const child of descendants) {
      const methods = new Map(effective);
      combinedUncertainty(methods, [effective]);
      memberEntries(child, methods, { statics: false, fields: false, privateOnly: true });
      memberEntries(child, methods, { statics: false, fields: true });
      constructorCallables(child, methods);
      const alternatives = constructorAlternatives(child, methods);
      effective = alternatives.length === 0 ? methods : unionMethods([methods, ...alternatives]);
    }
    const unresolved = classes[0]?.heritageClauses?.some(
      (clause) => clause.token === SyntaxKind.ExtendsKeyword,
    );
    combinedSuperMethods(effective, [methodsForClasses(classes, false, unresolved)]);
    return effective;
  }
  return undefined;
}

/** A descendant can return its own object on a path that does not keep the result of super(). */
function constructorAlternatives(
  declared: ClassLikeDeclaration,
  own: HeldMethods,
): readonly HeldMethods[] {
  const constructor = declared.members.find(
    (each) => isConstructorDeclaration(each) && each.body !== undefined,
  );
  if (constructor === undefined) return [];
  const found: HeldMethods[] = [];
  for (const value of replacementsOf(constructor)) {
    if (isObjectLiteralExpression(value) && !unknownReplacement(value)) {
      found.push(objectMethods(value));
    } else {
      found.push(opaqueTable());
    }
  }
  return [...found, ...receiverAlternatives(constructor, own)];
}

/**
 * The name of the class what `value` holds an instance of, where the code makes it of a class it
 * does not declare — `ViewerBox` of `const box = new ViewerBox()`, `ViewerBox` an import — which
 * another module may declare.
 */
export function madeOf(value: Expression): Expression | undefined {
  const held = heldValue(value);
  const made = held !== undefined && isNewExpression(held) ? unwrapped(held.expression) : undefined;
  return made !== undefined &&
    (isIdentifier(made) ||
      isPropertyAccessExpression(made) ||
      isElementAccessExpression(made) ||
      isAwaitExpression(made) ||
      isCallExpression(made)) &&
    constructorOf(made) === undefined
    ? made
    : undefined;
}

/**
 * What `value` holds the answer of a call of, through lexical receiver aliases: `Response.json` of
 * `const response = Response.json(data)`.
 */
export function calledOf(value: Expression): Expression | undefined {
  const held = heldValue(value);
  return held !== undefined && isCallExpression(held) ? unwrapped(held.expression) : undefined;
}

/** A constructor's sole unconditional returned literal replaces the instance and its methods. */
export function returnedObject(
  declared: ClassLikeDeclaration,
): ObjectLiteralExpression | undefined {
  const constructor = declared.members.find(
    (member): member is ConstructorDeclaration =>
      isConstructorDeclaration(member) && member.body !== undefined,
  );
  const body = constructor?.body;
  const last = body?.statements.at(-1);
  if (body === undefined || last === undefined || !isReturnStatement(last)) {
    return undefined;
  }
  const value = last.expression === undefined ? undefined : unwrapped(last.expression);
  if (value === undefined || !isObjectLiteralExpression(value) || unknownReplacement(value)) {
    return undefined;
  }
  const otherReturns = new Set<Node>();
  const visit = (node: Node): void => {
    if (otherReturns.size > 0 || (node !== body && (ownsThis(node) || isArrowFunction(node)))) {
      return;
    }
    if (node !== last && isReturnStatement(node)) {
      otherReturns.add(node);
      return;
    }
    node.forEachChild(visit);
  };
  visit(body);
  return otherReturns.size === 0 ? value : undefined;
}

/** Accessors, spreads and constructor-this closures do not establish the returned own methods. */
function unknownReplacement(value: ObjectLiteralExpression): boolean {
  return value.properties.some((property) => {
    if (
      isGetAccessorDeclaration(property) ||
      isSetAccessorDeclaration(property) ||
      isSpreadAssignment(property)
    ) {
      return true;
    }
    const fn = isPropertyAssignment(property) ? unwrapped(property.initializer) : undefined;
    if (fn === undefined || !isArrowFunction(fn)) {
      return false;
    }
    const captured = new Set<Node>();
    const visit = (node: Node): void => {
      if (receiverOf(node)) {
        captured.add(node);
      } else if (!ownsThis(node)) {
        node.forEachChild(visit);
      }
    };
    visit(fn);
    return captured.size > 0;
  });
}

/**
 * The methods of what `call` answers, of a function of the module's it calls by its name —
 * `makeCounter()` of `function makeCounter() { return { n: 0, bump() { return ++this.n; } }; }` —
 * of each value the function answers on every return path and branch (`collectMethods`).
 */
function collectAnswered(call: CallExpression, collecting: Collecting): void {
  const callee = unwrapped(call.expression);
  const fn = isIdentifier(callee) ? functionOf(declarationOf(callee)) : undefined;
  if (fn === undefined || collecting.seen.has(fn)) return;
  collecting.seen.add(fn);
  for (const answer of answersOf(fn)) collectMethods(answer, collecting);
}

/** The function `declared` is: one declared so, or a variable's of an arrow or a function. */
function functionOf(declared: Declared | undefined): Node | undefined {
  if (declared === undefined || isClassDeclaration(declared)) {
    return undefined;
  }
  if (isFunctionDeclaration(declared)) {
    return declared;
  }
  const value = declared.initializer === undefined ? undefined : unwrapped(declared.initializer);
  return value !== undefined && (isArrowFunction(value) || isFunctionExpression(value))
    ? value
    : undefined;
}

/**
 * Whether the method `name` of `methods`, called, writes through `this` — what `writtenBy` says a
 * node writes into, of `this` — or calls another of them, `this.add(1)`, that does; the functions
 * in it of a `this` of their own passed over.
 */
export function writesThis(
  methods: HeldMethods,
  name: string,
  writtenBy: (node: Node) => Node | undefined,
  context: ThisWriting,
): boolean {
  if (unknownMethod(methods, name)) {
    const call = context.call;
    if (call !== undefined) {
      const callee = unwrapped(calleeOf(call));
      const target =
        isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
          ? callee.expression
          : callee;
      context.onWrite?.(target, call, context.projection);
    }
    return true;
  }
  const method = methods.get(name);
  if (method === undefined) return false;
  const candidates = methodBodies(method);
  const walked = context.walked ?? new MethodWalk();
  let changed = false;
  for (const each of candidates) {
    if (context.seen.has(methodKey(each))) continue;
    changed =
      methodWritesThis(context.receiver ?? methods, each, writtenBy, { ...context, walked }) ||
      changed;
    if (changed && context.onWrite === undefined) return true;
  }
  return changed;
}

/** Whether one possible method body writes this receiver, or calls another possible writer. */
export function methodWritesThis(
  methods: HeldMethods,
  method: Node,
  writtenBy: (node: Node) => Node | undefined,
  context: ThisWriting & { readonly observedGetter?: Node | undefined },
): boolean {
  const { call } = context;
  const seen = new Set([...context.seen, methodKey(method)]);
  const deferred = deferredBody(method, call);
  const walked = context.walked ?? new MethodWalk();
  const observeResult = context.observedGetter === method;
  if (!walked.enter(methods, method, observeResult ? method : deferred, context)) return false;
  const invokedOn = context.invokedOn ?? directReceiver(context);
  const reading = invokedOn === undefined ? context : { ...context, invokedOn };
  const next = { ...reading, seen, walked };
  const suspended = observeResult ? returnedGetterArrows(method) : undefined;
  let found = false;
  const visit = (node: Node): void => {
    if (
      node === deferred ||
      suspended?.has(node) === true ||
      (found && context.onWrite === undefined)
    )
      return;
    if (node !== method && ownsThis(node)) {
      for (const each of definedExpressions(node)) visit(each);
      return;
    }
    const invocation = isInvocation(node) ? node : undefined;
    const changes = writesReceiver(node, writtenBy, reading);
    const nested =
      invocation !== undefined &&
      nestedMethodWrites(methods, invocation, writtenBy, {
        context: next,
        walking: { writesThis, methodWritesThis, methodKey, thisCalled },
      });
    const getter = privateGetterWrites(
      node,
      methods,
      context.projection,
      (body, projection, observe) => {
        return (
          !seen.has(methodKey(body)) &&
          methodWritesThis(methods, body, writtenBy, {
            ...next,
            projection,
            observedGetter: observe ? body : undefined,
          })
        );
      },
    );
    found = changes || nested || getter || found;
    if (!found || context.onWrite !== undefined) node.forEachChild(visit);
  };
  visit(method);
  return found;
}

/** Direct calls keep their actual receiver through sibling calls within the same walk. */
function directReceiver({ call }: ThisWriting): StreamReceiver | undefined {
  if (call === undefined) return undefined;
  const callee = unwrapped(calleeOf(call));
  return isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
    ? { value: callee.expression, point: call }
    : undefined;
}

/** An explicit invocation receiver can replace the one on the outer direct call. */
function streamReceiver(context: ThisWriting): StreamReceiver | undefined {
  const { projection, call, invokedOn } = context;
  if (projection === undefined) return invokedOn;
  if (projection.keys.length > 0) return undefined;
  if (projection.receiver === undefined) return invokedOn;
  return call === undefined ? undefined : { value: projection.receiver, point: call };
}

/** Whether `node` writes into the receiver, through any target of a pattern it assigns. */
function writesReceiver(
  node: Node,
  writtenBy: (node: Node) => Node | undefined,
  context: ThisWriting,
): boolean {
  const stream = isForOfStatement(node) ? consumedStream(node, streamReceiver(context)) : undefined;
  const written =
    isForOfStatement(node) && isVariableDeclarationList(node.initializer)
      ? stream
      : writtenBy(node);
  const targets = new Set(
    written === undefined
      ? []
      : targetsOf(written).filter((each) => receiverWrite(each, node, context.includeAwaited)),
  );
  if (stream !== undefined && receiverOf(stream)) targets.add(stream);
  for (const each of targets) context.onWrite?.(each, node, context.projection);
  return targets.size > 0;
}

/** A method body is visited once per receiver walk, even when super and this select different names. */
function methodKey(method: Node): string {
  return `${method.getSourceFile().fileName}:${String(method.pos)}`;
}

/** The lexical class a name declares or aliases, with alias cycles left unknown. */
function constructorOf(name: Expression): ClassLikeDeclaration | undefined {
  let value: Expression = name;
  const seen = new Set<Expression>();
  while (!seen.has(value)) {
    seen.add(value);
    if (isClassExpression(value)) {
      return value;
    }
    if (!isIdentifier(value)) {
      return undefined;
    }
    const declared = declarationOf(value);
    if (declared !== undefined && isClassDeclaration(declared)) {
      return declared;
    }
    const initializer = initializerOf(value);
    if (initializer === undefined) {
      return undefined;
    }
    value = unwrapped(initializer);
  }
  return undefined;
}

/** The surviving own bodies of one class, without applying a selected base's shadows. */
export function ownReceiverMethods(declared: ClassLikeDeclaration, statics: boolean): HeldMethods {
  const methods = new Map<string, Node | readonly Node[]>();
  memberEntries(declared, methods, { statics, fields: false });
  memberEntries(declared, methods, { statics, fields: true });
  if (!statics) constructorCallables(declared, methods);
  return methods;
}

/**
 * What a caller reads of an extends value: the class it names, none (`declared` absent) to leave to
 * lexical lookup, or `unread` where the chain may extend a class the code does not show, of which
 * no base is read.
 */
interface ReadBase {
  readonly declared?: ClassLikeDeclaration | undefined;
  readonly unread?: boolean;
}

/** How a caller resolves an imported base where lexical lookup cannot. */
export type BaseReading = (value: Expression) => ReadBase;

/** The surviving methods of a class or its instances, including source-written bases. */
export function receiverMethods(
  declared: ClassLikeDeclaration,
  statics: boolean,
  base?: BaseReading,
): HeldMethods {
  return methodsForClasses(baseClasses(declared, base), statics);
}

function methodsForClasses(
  classes: readonly ClassLikeDeclaration[],
  statics: boolean,
  unresolvedBase = false,
): HeldMethods {
  const methods = new Map<string, Node | readonly Node[]>();
  if (unresolvedBase) uncertainMethods(methods, new Set());
  for (const each of classes) {
    rememberSuperMethods(methods, each);
    memberEntries(each, methods, { statics, fields: false });
    if (statics) {
      memberEntries(each, methods, { statics, fields: true });
    }
  }
  if (!statics) {
    for (const each of classes) {
      memberEntries(each, methods, { statics, fields: true });
      constructorCallables(each, methods);
    }
  }
  return methods;
}

/** Known source-written bases, first, with alias and heritage cycles ending the walk. */
function baseClasses(
  declared: ClassLikeDeclaration,
  base?: BaseReading,
): readonly ClassLikeDeclaration[] {
  const classes: ClassLikeDeclaration[] = [];
  const seen = new Set<ClassLikeDeclaration>();
  let current: ClassLikeDeclaration | undefined = declared;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    classes.unshift(current);
    current = baseClass(current, base);
  }
  return classes;
}

/** A class's explicit extends value, when its lexical source identifies another class. */
function baseClass(
  declared: ClassLikeDeclaration,
  base?: BaseReading,
): ClassLikeDeclaration | undefined {
  const clauses = declared.heritageClauses;
  if (clauses === undefined) {
    return undefined;
  }
  for (const clause of clauses) {
    if (clause.token !== SyntaxKind.ExtendsKeyword) {
      continue;
    }
    for (const type of clause.types) {
      if (isExpressionWithTypeArguments(type)) {
        return extendedClass(unwrapped(type.expression), base);
      }
    }
  }
  return undefined;
}

/** The class an extends value names: what `base` reads, else lexical lookup; none where it says so. */
function extendedClass(value: Expression, base?: BaseReading): ClassLikeDeclaration | undefined {
  const read = base?.(value);
  if (read?.unread === true) return undefined;
  return read?.declared ?? (isIdentifier(value) ? constructorOf(value) : inlineClass(value));
}

/** An inline class is a known base; calls and other heritage values remain unknown. */
function inlineClass(value: Expression): ClassLikeDeclaration | undefined {
  return isClassExpression(value) ? value : undefined;
}

/** A this/super method selector: its immutable name, null if unknown, or no receiver dispatch. */
function thisCalled(callee: Node): string | null | undefined {
  if (
    (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) ||
    (!receiverOf(callee.expression, true) && callee.expression.kind !== SyntaxKind.SuperKeyword)
  )
    return undefined;
  return isPropertyAccessExpression(callee)
    ? keyOf(callee.name)
    : (frameMemberName(callee) ?? null);
}
