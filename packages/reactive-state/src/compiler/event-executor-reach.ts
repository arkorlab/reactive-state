import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isComputedPropertyName,
  isDecorator,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isHeritageClause,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { isAnswering, overloadsOf } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { computesValue } from './event-executor-values.ts';
import {
  constantHolding,
  type Followed,
  followedCount,
  handedFormals,
  type ResolverUses,
  seenBinding,
  seenBoundUse,
  seenContainerUse,
  seenStored,
  tested,
} from './event-resolver-holders.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { forEachDecorator, forEachHeaderNode, isDeferredMember } from './statement-call-scopes.ts';

/**
 * What a native Promise executor's settlement walk (`event-promise-executors.ts`) reads past its
 * plain body: a nested function or class that may run — invoked, handed to a call, held where
 * something may invoke it — and whether its resolver has a use the walk cannot see every call of,
 * where the settlement may then be any value the executor reaches.
 */

const REFLECT_APPLY: ReadonlySet<string> = new Set(['Reflect.apply']);

const ALIAS_LIMIT = { rounds: 64 } as const;

interface RunCheck {
  readonly live: ReadonlySet<Node>;
  readonly seen: Set<Node>;
  readonly generator: boolean;
  readonly skip: Node | undefined;
}

/** Whether `node` is a generator or async-generator function or method (`*`). */
export function isGenerator(node: Node): boolean {
  return (
    (isFunctionDeclaration(node) || isFunctionExpression(node) || isMethodDeclaration(node)) &&
    node.asteriskToken !== undefined
  );
}

/** Whether `node` is a callable or class whose body runs only when a live use reaches it. */
function isDeferred(node: Node): boolean {
  return (
    isAnswering(node) ||
    isSetAccessorDeclaration(node) ||
    isClassDeclaration(node) ||
    isClassExpression(node)
  );
}

/** The code a declaration is read in: the body of the function around it, or its module. */
function scopeOf(declaration: Node): Node {
  for (let at = declaration.parent; ; at = at.parent)
    if ((at !== declaration && isAnswering(at)) || isSourceFile(at)) return at;
}

/** Whether the read `name` is of the binding `declaration` declares, overloads included. */
function declaredBy(name: Identifier, declaration: Node): boolean {
  const declared: Node | undefined = frameDeclarationOf(name);
  if (declared === declaration) return true;
  return (
    declared !== undefined &&
    isFunctionDeclaration(declared) &&
    isFunctionDeclaration(declaration) &&
    overloadsOf(declaration).includes(declared)
  );
}

/** Whether `node` is a live read of `declaration`'s `name`. */
function liveBindingRead(
  node: Node,
  declaration: Node,
  name: Identifier,
  check: RunCheck,
): node is Identifier {
  return (
    node !== name &&
    check.live.has(node) &&
    isIdentifier(node) &&
    node.text === name.text &&
    readsBinding(node) &&
    declaredBy(node, declaration)
  );
}

/** The live reads of the binding `declaration` declares, as `name`, outside `check.skip`. */
function readsOf(declaration: Node, name: Identifier, check: RunCheck): readonly Identifier[] {
  const found: Identifier[] = [];
  const visit = (node: Node): void => {
    if (node === check.skip) return;
    if (liveBindingRead(node, declaration, name, check)) found.push(node);
    node.forEachChild(visit);
  };
  visit(scopeOf(declaration));
  return found;
}

/** Whether `declaration` is a plain `const`, `let` or `var` variable initialized to `at`. */
function plainVariable(
  declaration: Node,
  at: Node,
): declaration is VariableDeclaration & { readonly name: Identifier } {
  return (
    isVariableDeclaration(declaration) &&
    isExpression(at) &&
    declaration.initializer === at &&
    isIdentifier(declaration.name) &&
    isVariableDeclarationList(declaration.parent) &&
    /^(?:const|let|var)\b/u.test(declaration.parent.getText(declaration.getSourceFile()))
  );
}

/**
 * Whether the value `node` stands for may be run where it stands: invoked, constructed, handed to a
 * call, or held — in an object, an array, a variable read so, a return — where something may run
 * it. Calling a generator only makes an iterator, which runs the body only where the iterator
 * itself is used (`check.generator`). Not where it is only tested, or written as a statement alone.
 */
function heldToRun(node: Node, check: RunCheck): boolean {
  const { at, parent } = useOf(node);
  if (tested(parent) || isExpressionStatement(parent)) return false;
  if (check.generator && isCallExpression(parent) && parent.expression === at)
    return mayRunAt(parent, { ...check, generator: false });
  if (plainVariable(parent, at))
    return readsOf(parent, parent.name, check).some((each) => mayRunAt(each, check));
  const container = literalContainer(parent, at);
  if (container !== undefined) return mayRunAt(container, { ...check, generator: false });
  return true;
}

/** The container whose live use may execute a callable stored in a literal entry. */
function literalContainer(parent: Node, at: Node): Node | undefined {
  if (isArrayLiteralExpression(parent)) return parent;
  if (
    isPropertyAssignment(parent) &&
    parent.initializer === at &&
    isObjectLiteralExpression(parent.parent)
  )
    return parent.parent;
  return undefined;
}

/** Whether the read `node` of a function, iterator or class may run it (`heldToRun`), once. */
function mayRunAt(node: Node, check: RunCheck): boolean {
  if (check.seen.has(node)) return false;
  check.seen.add(node);
  return heldToRun(node, check);
}

/**
 * Whether a nested function, generator call or class within `live` executor code may run: a
 * declaration read in `live` where it may run (`heldToRun`), an expression standing where it may, a
 * method of an object or a class that may — not one merely declared, referenced only inside dead
 * functions, an unresumed generator call, or a value read only by `void`, `typeof` or a comparison.
 */
function mayRun(node: Node, live: ReadonlySet<Node>): boolean {
  const check: RunCheck = {
    live,
    seen: new Set<Node>(),
    generator: isGenerator(node),
    skip: isDeferred(node) ? node : undefined,
  };
  if ((isFunctionDeclaration(node) || isClassDeclaration(node)) && node.name !== undefined)
    return readsOf(node, node.name, check).some((each) => mayRunAt(each, check));
  const owner = node.parent;
  // A member of a class the walk entered runs as the class does.
  if (isClassDeclaration(owner) || isClassExpression(owner)) return true;
  if (isObjectLiteralExpression(owner)) return mayRunAt(owner, { ...check, generator: false });
  return mayRunAt(node, check);
}

/** Whether a call hands the resolver `at` to source helpers whose formal at its place is read. */
function handedToFollowed(call: CallExpression, at: Node, uses: ResolverUses): boolean {
  const unwrappedCallee = unwrapped(call.expression);
  if (framedNativeConstructor(unwrappedCallee, REFLECT_APPLY))
    return isExpression(at) && call.arguments[0] === at;
  return handedFormals(call, at, uses)?.every((formal) => uses.resolvers.has(formal)) ?? false;
}

/** Whether a member read off the resolver, `member`, is a use the walk sees every call of. */
function seenMember(member: Node, followed: Followed): boolean {
  const key = frameMemberName(member);
  const { at, parent } = useOf(member);
  if (!isCallExpression(parent) || parent.expression !== at)
    return key === 'length' || key === 'name';
  if (key === 'call' || key === 'apply') return true;
  // A binding the code calls where it makes it hands what the call is handed, which the walk reads.
  return key === 'bind' && seenBinding(parent, followed);
}

/**
 * Whether the use of a resolver `reference` — its name, a `const` given it, a rest slot of it —
 * is one the walk sees every call of: a call, `.call`, `.apply`, a `.bind` called where it is made
 * or given to a `const`, a hand-off to `Reflect.apply` or to a source helper whose formal it
 * follows, a `const` given it (`aliases`), a member of a container the walk follows, a test. Any
 * other — handed to a call of something else, held, returned — is not.
 */
function seenUse(reference: Node, uses: ResolverUses, followed: Followed): boolean {
  const { at, parent } = useOf(reference);
  if (tested(parent)) return true;
  if (isCallExpression(parent) && parent.expression === at) return true;
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  )
    return seenMember(parent, followed);
  if (constantHolding(parent, at)) {
    followed.aliases.add(parent);
    return true;
  }
  if (isCallExpression(parent) && handedToFollowed(parent, at, uses)) return true;
  return seenStored(at, parent, uses, followed);
}

/** Whether a read of a rest resolver formal, `name`, is a use the walk sees: another slot's too. */
function seenRestUse(
  name: Identifier,
  restIndex: number,
  uses: ResolverUses,
  followed: Followed,
): boolean {
  const { at, parent } = useOf(name);
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return tested(parent);
  const key = frameMemberName(parent);
  if (key !== String(restIndex)) return key !== undefined;
  return seenUse(parent, uses, followed);
}

/** Whether one reached identifier read `name` keeps every resolver call in the walk's sight. */
function seenResolverName(
  name: Identifier,
  uses: ResolverUses,
  restIndex: number | undefined,
  followed: Followed,
): boolean {
  const declaration = frameDeclarationOf(name);
  if (declaration === undefined || Object.is(declaration.name, name)) return true;
  if (followed.bounds.has(declaration) && !seenBoundUse(name, followed)) return false;
  if (followed.containers.has(declaration) && !seenContainerUse(name, uses, followed)) return false;
  if (!uses.resolvers.has(declaration) && !followed.aliases.has(declaration)) return true;
  const rest = isParameterDeclaration(declaration) && declaration.dotDotDotToken !== undefined;
  return rest && restIndex !== undefined
    ? seenRestUse(name, restIndex, uses, followed)
    : seenUse(name, uses, followed);
}

/** How a resolver the walk follows is used past what the walk sees every call of. */
interface ResolverReach {
  /** Some use of a followed resolver is one the walk does not see every call of. */
  readonly outOfSight: boolean;
  /** A resolver was stored outside the executor, to be called there with values the walk never reads. */
  readonly leaves: boolean;
}

/**
 * Whether a resolver the walk follows has a read, among `names` — what the walk reached — whose use
 * the walk does not see every call of (`seenUse`): handed to a call of something else, held,
 * returned, given a binding other than a `const`; and whether one is stored outside the executor.
 */
export function resolverReach(
  names: readonly Identifier[],
  uses: ResolverUses,
  restIndex: number | undefined,
): ResolverReach {
  const followed: Followed = {
    aliases: new Set(),
    bounds: new Set(),
    containers: new Set(),
    leaves: false,
  };
  let outOfSight = false;
  // Propagate what the walk follows to a bounded fixed point before accepting all reads as seen.
  for (let round = 0; round < ALIAS_LIMIT.rounds; round += 1) {
    const before = followedCount(followed);
    for (const name of names) {
      if (!seenResolverName(name, uses, restIndex, followed)) outOfSight = true;
    }
    if (followedCount(followed) === before) return { outOfSight, leaves: followed.leaves };
  }
  return { outOfSight: true, leaves: true };
}

/** What a settlement walk reached: the calls, the names read and the values computed there. */
interface ExecutorWalk {
  readonly calls: readonly CallExpression[];
  readonly names: readonly Identifier[];
  readonly computed: readonly Expression[];
}

interface WalkState {
  readonly calls: CallExpression[];
  readonly names: Identifier[];
  readonly computed: Expression[];
  readonly pending: Node[];
  readonly followed: Set<Node>;
  readonly deferred: Set<Node>;
  readonly generators: Set<CallExpression>;
  readonly frames: ResolverUses['frames'];
}

/**
 * Source bodies a live `call` enters now, remembering generator calls whose iterator is deferred.
 */
function invokedExecutorBodies(call: CallExpression, state: WalkState): readonly Node[] {
  return state.frames(call).flatMap(({ source }) => {
    if (!isAnswering(source) || source.body === undefined) return [];
    if (!isGenerator(source) || mayRun(call, state.followed)) return [source.body];
    state.generators.add(call);
    return [];
  });
}

/** Generator bodies of a previously visited `call` once its returned iterator is seen to run. */
function generatorExecutorBodies(
  call: CallExpression,
  frames: ResolverUses['frames'],
): readonly Node[] {
  return frames(call).flatMap(({ source }) => {
    if (!isAnswering(source) || source.body === undefined || !isGenerator(source)) return [];
    return [source.body];
  });
}

/** Code run when defining a class, even if an instance or method never runs. */
function visitClassDefinition(node: ClassLikeDeclaration, pending: Node[]): void {
  node.forEachChild((child) => {
    if (
      isDecorator(child) ||
      (isHeritageClause(child) && child.token === SyntaxKind.ExtendsKeyword)
    )
      pending.push(child);
  });
  for (const member of node.members) {
    if (isClassStaticBlockDeclaration(member)) pending.push(member);
    if (
      isPropertyDeclaration(member) &&
      member.initializer !== undefined &&
      member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true
    )
      pending.push(member.initializer);
    member.forEachChild((child) => {
      if (isComputedPropertyName(child) || isDecorator(child)) pending.push(child);
      else if (isParameterDeclaration(child)) {
        forEachDecorator(child.modifiers, (decorator) => {
          pending.push(decorator);
        });
      }
    });
  }
}

/** One step of `executorWalk`: `node` recorded, or a callable or class held until a live use. */
function visitExecutorNode(node: Node, state: WalkState): void {
  if (state.followed.has(node) || isTypeOnly(node)) return;
  if (isDeferred(node) && !mayRun(node, state.followed)) {
    if (!state.deferred.has(node)) visitDeferredDefinition(node, state.pending);
    state.deferred.add(node);
    return;
  }
  state.followed.add(node);
  if (isIdentifier(node) && readsBinding(node)) state.names.push(node);
  if (computesValue(node)) state.computed.push(node);
  if (isCallExpression(node)) {
    state.calls.push(node);
    state.pending.push(...invokedExecutorBodies(node, state));
  }
  node.forEachChild((child) => {
    state.pending.push(child);
  });
}

/** Computed names and decorators run before a deferred member's body is called. */
function visitDeferredDefinition(node: Node, pending: Node[]): void {
  if (isClassDeclaration(node) || isClassExpression(node)) {
    visitClassDefinition(node, pending);
  } else if (isDeferredMember(node)) {
    forEachHeaderNode(node, (header) => {
      pending.push(header);
    });
  }
}

/** Any deferred callable, class or generator call that newly reached live code runs, queued. */
function wakeDeferredNodes(state: WalkState): void {
  for (const node of state.deferred) {
    if (!mayRun(node, state.followed)) continue;
    state.deferred.delete(node);
    state.pending.push(node);
  }
  for (const call of state.generators) {
    if (!mayRun(call, state.followed)) continue;
    state.generators.delete(call);
    state.pending.push(...generatorExecutorBodies(call, state.frames));
  }
}

/**
 * The code an executor's `body` runs: its own, what transitively runs of what it nests, and its
 * helpers'.
 */
export function executorWalk(body: Node, frames: ResolverUses['frames']): ExecutorWalk {
  const state: WalkState = {
    calls: [],
    names: [],
    computed: [],
    pending: [body],
    followed: new Set<Node>(),
    deferred: new Set<Node>(),
    generators: new Set<CallExpression>(),
    frames,
  };
  while (state.pending.length > 0) {
    for (let node = state.pending.pop(); node !== undefined; node = state.pending.pop()) {
      visitExecutorNode(node, state);
    }
    wakeDeferredNodes(state);
  }
  return { calls: state.calls, names: state.names, computed: state.computed };
}
