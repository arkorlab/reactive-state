import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isElementAccessExpression,
  isExpression,
  isCallExpression,
  isClassExpression,
  isSetAccessorDeclaration,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  type TaggedTemplateExpression,
  type CallExpression,
  isNewExpression,
  type NewExpression,
  isSourceFile,
  isVariableStatement,
  isVariableDeclaration,
  type Node,
  type Statement,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { type Answering, isAnswering, parametersOf } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { mayMakeCollection } from './collection-values.ts';
import { memberPath } from './exported-values.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { declarationOf, initializerOf } from './framed.ts';
import { targetsOf } from './kept-code.ts';
import { readsOf } from './local-module-reads.ts';
import { writesOf } from './local-writes.ts';
import { middlewareArrayComparison } from './middleware-array-elements.ts';
import { middlewareCopiedCollections } from './middleware-enumerations.ts';
import { middlewareLiteralCollection } from './middleware-literal-containers.ts';
import { copiedBelow, restElementOf, restSourceSelection } from './middleware-rest-copies.ts';
import {
  middlewareCollectionArgument,
  middlewareHeldArgument,
  middlewareSelectedMutation,
} from './middleware-selected-values.ts';
import {
  copiedBinding,
  literalSelection,
  primitiveSnapshotValue,
  selectedValue,
  unchangedSnapshotSelection,
  unreadReaches,
} from './middleware-selections.ts';
import { callbackMutation, serializationMutation } from './middleware-serialization-writes.ts';
import { copied } from './middleware-shallow-copies.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { knownKeys, takenApart } from './write-binding-paths.ts';
import { writtenBy } from './written.ts';

/** Whether a literal collection copied into both middleware parts is mutated between those parts. */

interface Constant {
  readonly statement: Statement;
  readonly declares: readonly string[];
}

const PRIMITIVES = new Set([
  SyntaxKind.BigIntLiteral,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TrueKeyword,
]);

const READ_ONLY_CALLS = new Set([
  'Boolean',
  'JSON.stringify',
  'Number',
  'Object.entries',
  'Object.getOwnPropertyDescriptor',
  'Object.getOwnPropertyDescriptors',
  'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols',
  'Object.getPrototypeOf',
  'Object.hasOwn',
  'Object.is',
  'Object.isExtensible',
  'Object.isFrozen',
  'Object.isSealed',
  'Object.keys',
  'Object.values',
  'Reflect.get',
  'Reflect.getOwnPropertyDescriptor',
  'Reflect.getPrototypeOf',
  'Reflect.has',
  'Reflect.isExtensible',
  'Reflect.ownKeys',
  'String',
]);

/** The first shared collection whose mutable identity the host also reads, through constant aliases. */
export function mutatedSharedConstant<T extends Constant>(
  constants: readonly T[],
  readByBoth: (constant: T) => boolean,
  readOnHost: (name: string) => boolean,
): T | undefined {
  const reached = hostIdentities(constants, readOnHost);
  const shared = new Set<VariableDeclaration>();
  for (const constant of constants) {
    if (readByBoth(constant) && isVariableStatement(constant.statement)) {
      for (const declaration of constant.statement.declarationList.declarations)
        shared.add(declaration);
    }
  }
  for (const constant of constants) {
    if (!isVariableStatement(constant.statement)) continue;
    if (
      constant.statement.declarationList.declarations.some((declaration) =>
        mutatedBinding(declaration, reached, shared),
      )
    )
      return constant;
  }
  return undefined;
}

/** Selected shared identities whose written collection is changed in this middleware. */
function mutatedBinding(
  declaration: VariableDeclaration,
  reached: ReadonlySet<string>,
  shared: ReadonlySet<VariableDeclaration>,
): boolean {
  for (const name of bindingIdentifiers(declaration.name)) {
    if (!reached.has(name.text)) continue;
    for (const initializer of bindingValues(declaration, name)) {
      const value = unwrapped(initializer);
      if (
        mayMakeCollection(value) &&
        (shared.has(declaration) || sharedOrigin(value, shared)) &&
        mutated(declaration, name, initializer)
      )
        return true;
    }
  }
  return false;
}

/** A selected literal keeps the originating declaration copied into both middleware parts. */
function sharedOrigin(value: Expression, shared: ReadonlySet<VariableDeclaration>): boolean {
  let at: Node = value;
  while (!isVariableDeclaration(at) && !isSourceFile(at)) at = at.parent;
  return isVariableDeclaration(at) && shared.has(at);
}

/**
 * Whether what `name` holds — a collection a default of the middleware's context's pattern gives —
 * is written or handed to a call that may write it where it is bound, as a shared constant's is.
 */
export function mutatedCollection(name: Identifier, initializer: Expression | undefined): boolean {
  return unsafeCollection(name, initializer, ownerOf(name), new Set());
}

/** Host value dependencies stop at a proven copied primitive, rather than retaining its container. */
function hostIdentities(
  constants: readonly Constant[],
  readOnHost: (name: string) => boolean,
): ReadonlySet<string> {
  const declarations = constantDeclarations(constants);
  const pending = [...declarations.keys()].filter((name) => readOnHost(name));
  const reached = new Set<string>();
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (reached.has(name)) continue;
    reached.add(name);
    const declaration = declarations.get(name);
    if (declaration === undefined) continue;
    const binding = bindingIdentifiers(declaration.name).find((each) => each.text === name);
    if (binding === undefined) continue;
    for (const initializer of bindingValues(declaration, binding, true)) {
      if (!primitiveSnapshot(initializer)) pending.push(...identityReads(initializer));
    }
  }
  return reached;
}

/** The identities an initializer retains, including reads delayed beyond its copied primitives. */
function identityReads(initializer: Expression): readonly string[] {
  const names: string[] = [];
  const nodes: { readonly node: Node; readonly immediate: boolean }[] = [
    { immediate: true, node: initializer },
  ];
  for (let each = nodes.pop(); each !== undefined; each = nodes.pop()) {
    const { node } = each;
    const immediate =
      each.immediate &&
      !isAnswering(node) &&
      !isClassExpression(node) &&
      !isSetAccessorDeclaration(node);
    if (immediate && isExpression(node) && primitiveSnapshot(node)) continue;
    if (isIdentifier(node) && readsBinding(node)) names.push(node.text);
    node.forEachChild((child) => {
      nodes.push({ immediate, node: child });
    });
  }
  return names;
}

/** Each pure constant name retains the written declaration its host copy would evaluate. */
function constantDeclarations(
  constants: readonly Constant[],
): ReadonlyMap<string, VariableDeclaration> {
  const declarations = new Map<string, VariableDeclaration>();
  for (const constant of constants) {
    if (!isVariableStatement(constant.statement)) continue;
    for (const declaration of constant.statement.declarationList.declarations) {
      for (const name of bindingIdentifiers(declaration.name)) {
        declarations.set(name.text, declaration);
      }
    }
  }
  return declarations;
}

/**
 * A pattern's selected literal data and written defaults, without retaining unrelated entries; of
 * the host's identities (`whole`), a given value the compile cannot select through literal own
 * properties — a call's answer, an object spread — stands whole in its place.
 */
function bindingValues(
  declaration: VariableDeclaration,
  name: Identifier,
  whole = false,
): readonly Expression[] {
  const { initializer } = declaration;
  if (initializer === undefined) return [];
  if (isIdentifier(declaration.name)) return [initializer];
  const apart = takenApart(declaration.name, name.text);
  const rest = restElementOf(name);
  const location = rest === undefined ? undefined : restSourceSelection(rest, []);
  const values: Expression[] = [];
  for (const given of [
    { value: initializer, keys: location?.keys ?? apart.keys },
    ...apart.defaults,
  ]) {
    const selected = literalSelection(given.value, knownKeys(given.keys));
    const stale =
      whole &&
      selected !== undefined &&
      primitiveSnapshotValue(selected.value, PRIMITIVES) &&
      !unchangedSnapshotSelection(given.value, selected.references);
    if (selected !== undefined && !stale) values.push(selected.value);
    else if (whole) values.push(given.value);
  }
  return values;
}

/** Written updates, native mutating methods and writes through lexical aliases in this middleware. */
function mutated(
  declaration: VariableDeclaration,
  name: Identifier,
  initializer: Expression,
): boolean {
  return unsafeCollection(name, initializer, ownerOf(declaration), new Set());
}

/** A collection's writes or escapes into a call whose corresponding parameter is not proven readonly. */
function unsafeCollection(
  name: Identifier,
  initializer: Expression | undefined,
  owner: Node,
  visiting: ReadonlySet<Identifier>,
): boolean {
  if (visiting.has(name)) return true;
  const inner = new Set([...visiting, name]);
  const found = writesOf(name, initializer, {
    owner,
    visiting: new Set(),
    calls: { functionOf: sourceFunction },
  });
  return (
    found.changes ||
    found.values.length > 0 ||
    writtenMutation(owner, name, initializer) ||
    escapes(owner, name, inner, initializer) ||
    copied(owner, name)
  );
}

/** The lexical callable containing a declaration, rather than the whole application. */
function ownerOf(node: Node): Node {
  let owner = node;
  while (!isSourceFile(owner) && !isAnswering(owner)) owner = owner.parent;
  return owner;
}

/** Identity-preserving collection arguments passed beyond a known readonly callable. */
function escapes(
  owner: Node,
  declared: Identifier,
  visiting: ReadonlySet<Identifier>,
  collection: Expression | undefined,
): boolean {
  const pending: Node[] = [owner];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      (isCallExpression(node) || isNewExpression(node) || isTaggedTemplateExpression(node)) &&
      unsafeCall(node, declared, visiting, collection)
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Native reads and source-written pure parameter uses do not escape a collection. */
function unsafeCall(
  call: CallExpression | NewExpression | TaggedTemplateExpression,
  declared: Identifier,
  visiting: ReadonlySet<Identifier>,
  collection: Expression | undefined,
): boolean {
  const expression = isTaggedTemplateExpression(call) ? call.tag : call.expression;
  const global = globalPathOf(unwrapped(expression))?.join('.');
  if (global === 'JSON.stringify' && !isTaggedTemplateExpression(call))
    return serializationMutation(call, {
      retains: (value) => collectionArgument(value, declared, collection),
      mutates: (name, owner) => unsafeCollection(name, undefined, owner, visiting),
      functionOf: sourceFunction,
      primitives: PRIMITIVES,
    });
  if (global !== undefined && READ_ONLY_CALLS.has(global)) return false;
  if (isCallExpression(call)) {
    const compared = middlewareArrayComparison(call);
    if (compared !== undefined && collectionArgument(compared, declared, collection)) return true;
  }
  if (
    isCallExpression(call) &&
    callbackMutation(call, {
      retains: (value) => collectionArgument(value, declared, collection),
      mutates: (name, owner) => unsafeCollection(name, undefined, owner, visiting),
      functionOf: sourceFunction,
      primitives: PRIMITIVES,
    })
  )
    return true;
  const fn = isNewExpression(call) ? undefined : sourceFunction(expression);
  const retains = (argument: Expression): boolean =>
    collectionArgument(argument, declared, collection);
  const writes = (index: number): boolean => writtenParameter(fn, index, visiting);
  if (isTaggedTemplateExpression(call))
    return tagSubstitutions(call).some((argument, index) => retains(argument) && writes(index + 1));
  const given = call.arguments ?? [];
  const prefix = framedArgumentPrefix(call, given, Infinity);
  if (!prefix.unknown && (prefix.alternatives?.length ?? 0) === 0)
    return prefix.values.some((argument, index) => retains(argument) && writes(index));
  return possibleArguments(call).some((argument) => retains(argument));
}

/** A source parameter is read-only only where its bound names retain the existing local proof. */
function writtenParameter(
  fn: Answering | undefined,
  index: number,
  visiting: ReadonlySet<Identifier>,
): boolean {
  const parameter = fn === undefined ? undefined : parametersOf(fn)[index];
  return (
    parameter === undefined ||
    bindingIdentifiers(parameter.name).some((name) =>
      unsafeCollection(name, undefined, fn ?? ownerOf(name), visiting),
    )
  );
}

/** Unknown callable positions retain spread containers and their existing written tuple candidates. */
function possibleArguments(call: CallExpression | NewExpression): readonly Expression[] {
  return (call.arguments ?? []).flatMap((argument) => {
    if (!isSpreadElement(argument)) return [argument];
    const prefix = framedArgumentPrefix(call, [argument], Infinity);
    return [argument.expression, ...prefix.values, ...(prefix.alternatives ?? [])];
  });
}

/** A tag's substitutions start after its native strings argument, without fabricating that array. */
function tagSubstitutions(tag: TaggedTemplateExpression): readonly Expression[] {
  return isTemplateExpression(tag.template)
    ? tag.template.templateSpans.map((span) => span.expression)
    : [];
}

/**
 * A whole lexical alias or an explicitly selected nested collection keeps the original identity, as
 * does what the code selects as the collection or a literal holding it (`copied.decision` of
 * `const copied = { decision }`), and what a rest copy shares below its source's shell.
 */
function collectionArgument(
  argument: Expression,
  declared: Identifier,
  collection: Expression | undefined,
): boolean {
  return middlewareCollectionArgument(argument, {
    held: (value) =>
      collection !== undefined && middlewareHeldArgument(value, declared, unwrapped(collection)),
    same: (name) => sameCollection(name, declared),
    reflected: (value) => reflectedCollection(value, declared),
    select: selectedValue,
    alias: (name) => wholeAlias(name, declared),
  });
}

/** Bare aliases retain a parameter's identity even where its actual collection is not written in its body. */
function wholeAlias(reference: Identifier, declared: Identifier): boolean {
  const isRead = readsOf(declared, ownerOf(declared));
  const seen = new Set<Identifier>();
  let current: Identifier | undefined = reference;
  while (current !== undefined && !seen.has(current)) {
    if (isRead(current)) return true;
    seen.add(current);
    const initializer = initializerOf(current);
    const value = initializer === undefined ? undefined : unwrapped(initializer);
    current = value !== undefined && isIdentifier(value) ? value : undefined;
  }
  return false;
}

/** Counts and deletes, alongside native mutating calls, retain the declaration of their receiver. */
function writtenMutation(
  owner: Node,
  declared: Identifier,
  initializer: Expression | undefined,
): boolean {
  const pending: Node[] = [owner];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const written = writtenBy(node);
    if (
      written !== undefined &&
      targetsOf(written).some((target) => changedReceiver(target, node, declared, initializer))
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Replacing a primitive binding is distinct from writing a member or a mutating call's receiver. */
function changedReceiver(
  target: Node,
  operation: Node,
  declared: Identifier,
  initializer: Expression | undefined,
): boolean {
  if (
    !isPropertyAccessExpression(target) &&
    !isElementAccessExpression(target) &&
    !isCallExpression(operation) &&
    !isTaggedTemplateExpression(operation)
  )
    return false;
  const root = memberPath(target as Expression).root;
  if (
    (isIdentifier(root) && sameCollection(root, declared)) ||
    selectedMutation(target as Expression, operation, declared, initializer)
  )
    return true;
  const receiver = writtenObject(target as Expression, operation);
  return receiver !== undefined && reflectedCollection(receiver, declared);
}

/** A reflected own data collection retains the original literal's lexical declaration. */
function reflectedCollection(expression: Expression, declared: Identifier): boolean {
  const original = literalSelection(expression);
  const selected =
    original?.reflected === true ? original : middlewareLiteralCollection(expression);
  const copies = middlewareCopiedCollections(expression).flatMap((origin) => {
    const value = literalSelection(origin.of, origin.keys);
    return value === undefined
      ? []
      : [{ ...value, references: [...value.references, ...origin.references] }];
  });
  const candidates = selected === undefined ? copies : [selected, ...copies];
  const isRead = readsOf(declared, ownerOf(declared));
  return candidates.some((candidate) => {
    return (
      (isObjectLiteralExpression(candidate.value) || isArrayLiteralExpression(candidate.value)) &&
      candidate.references.some((reference) => reference === declared || isRead(reference))
    );
  });
}

/**
 * A selected literal keeps writes through its original holder, but replacing the member does not;
 * a rest copy keeps its own shell, but shares each value below it (`copiedBelow`).
 */
function selectedMutation(
  target: Expression,
  operation: Node,
  declared: Identifier,
  initializer: Expression | undefined,
): boolean {
  if (initializer === undefined) return false;
  const collection = unwrapped(initializer);
  if (!isObjectLiteralExpression(collection) && !isArrayLiteralExpression(collection)) return false;
  const receiver = writtenObject(target, operation);
  if (receiver === undefined) return false;
  if (unreadReaches(receiver, collection)) return true;
  const rest = restElementOf(declared);
  if (rest !== undefined) return copiedBelow(selectedValue(receiver), collection, rest);
  if (copiedBinding(declared)) return false;
  return middlewareSelectedMutation(receiver, collection);
}

/** The object a write writes into: a written member's holder, or a changing call's receiver. */
function writtenObject(target: Expression, operation: Node): Expression | undefined {
  const receiver = unwrapped(target);
  if (isCallExpression(operation) || isTaggedTemplateExpression(operation)) return receiver;
  return isPropertyAccessExpression(receiver) || isElementAccessExpression(receiver)
    ? unwrapped(receiver.expression)
    : undefined;
}

/** A receiver's original lexical collection through whole or member aliases. */
function sameCollection(reference: Identifier, declared: Identifier): boolean {
  const isRead = readsOf(declared, ownerOf(declared));
  const seen = new Set<Identifier>();
  let current: Identifier | undefined = reference;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    if (isRead(current)) return true;
    const initializer = initializerOf(current);
    const root = initializer === undefined ? undefined : memberPath(initializer).root;
    current = root !== undefined && isIdentifier(root) ? root : undefined;
  }
  return false;
}

/** A directly written local callable, following only unchanged lexical constant aliases. */
function sourceFunction(callee: Expression): Answering | undefined {
  const seen = new Set<Expression>();
  let value = unwrapped(callee);
  while (isIdentifier(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const declaration = declarationOf(value);
    if (declaration !== undefined && isAnswering(declaration)) return declaration;
    const initializer = initializerOf(value);
    if (initializer === undefined) return undefined;
    value = unwrapped(initializer);
  }
  return isAnswering(value) ? value : undefined;
}

/** A literal or selected literal member that is already a primitive when the constant is declared. */
function primitiveSnapshot(expression: Expression): boolean {
  const selected = literalSelection(expression);
  if (selected === undefined || !primitiveSnapshotValue(selected.value, PRIMITIVES)) return false;
  if (
    selected.reflected &&
    (!selected.quiet ||
      selected.references.some((reference) => framedQuietSource(reference) === undefined))
  )
    return false;
  return unchangedSnapshotSelection(expression, selected.references);
}
