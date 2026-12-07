import {
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isIdentifier,
  isLiteralExpression,
  isExpression,
  isGetAccessorDeclaration,
  isComputedPropertyName,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  NodeFlags,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { bindingUses } from './framed-local-uses.ts';
import { methodUncertaintyOf, uncertainMethods, unknownMethod } from './method-uncertainty.ts';
import { assignedTo, declaringOf, memberName, readsGlobal } from './write-declarations.ts';
import { membersGiven } from './write-members.ts';

type Methods = ReadonlyMap<string, Node | readonly Node[]>;
const FIELD_VALUES = new WeakMap<Node | readonly Node[], Expression>();
const OBJECTS = new WeakMap<ObjectLiteralExpression, Methods>();
const OWN_OBJECTS = new WeakMap<ObjectLiteralExpression, Methods>();
const STABLE = new WeakMap<VariableDeclaration, boolean>();
const PROTOTYPES = new WeakMap<VariableDeclaration, boolean>();

/** A nonexported whole constant whose source value cannot be replaced. */
function wholeConstant(node: Node): node is VariableDeclaration {
  return (
    isVariableDeclaration(node) &&
    isIdentifier(node.name) &&
    isVariableDeclarationList(node.parent) &&
    // eslint-disable-next-line no-bitwise -- An await using declaration carries both flags.
    (node.parent.flags & NodeFlags.Const) !== 0 &&
    // eslint-disable-next-line no-bitwise -- Await using also carries the const flag.
    (node.parent.flags & NodeFlags.Using) === 0 &&
    (!isVariableStatement(node.parent.parent) ||
      node.parent.parent.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) !== true)
  );
}

/**
 * The whole constant aliases that also need proof. Other runtime uses must copy entries or,
 * for a prototype reader, select the object as a prototype.
 */
function copiedAliases(
  variable: VariableDeclaration,
  prototype: boolean,
): readonly VariableDeclaration[] | undefined {
  if (
    !wholeConstant(variable) ||
    !isIdentifier(variable.name) ||
    assignedTo(variable).length > 0 ||
    membersGiven(variable.name).length > 0
  )
    return undefined;
  const aliases: VariableDeclaration[] = [];
  for (const name of bindingUses(variable.getSourceFile(), variable, true)) {
    const { at, parent } = useOf(name);
    if (isSpreadAssignment(parent) && parent.expression === at) continue;
    if (prototype && prototypeEntry(parent) && parent.initializer === at) continue;
    if (!wholeConstant(parent) || !isExpression(at) || parent.initializer !== at) return undefined;
    aliases.push(parent);
  }
  return aliases;
}

/** Memoize each proof after its aliases finish. An exposure invalidates its active ancestors. */
function stableAlias(variable: VariableDeclaration, prototype: boolean): boolean {
  const cache = prototype ? PROTOTYPES : STABLE;
  const active = new Set<VariableDeclaration>();
  const pending = [{ variable, finished: false }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const binding = next.variable;
    if (next.finished) {
      active.delete(binding);
      cache.set(binding, true);
      continue;
    }
    const known = cache.get(binding);
    if (known === true) continue;
    const aliases =
      known === false || active.has(binding) ? undefined : copiedAliases(binding, prototype);
    if (aliases === undefined) {
      cache.set(binding, false);
      for (const ancestor of active) cache.set(ancestor, false);
      return false;
    }
    active.add(binding);
    pending.push({ variable: binding, finished: true });
    for (const alias of aliases) pending.push({ variable: alias, finished: false });
  }
  return true;
}

/** A directly written object or an unexposed constant alias of one; calls remain opaque. */
function spreadLiteral(value: Expression, prototype = false): ObjectLiteralExpression | undefined {
  const seen = new Set<Node>();
  let at = unwrapped(value);
  while (isIdentifier(at)) {
    const variable = declaringOf(at)?.variable;
    if (
      variable === undefined ||
      !isVariableDeclaration(variable) ||
      variable.initializer === undefined ||
      !stableAlias(variable, prototype) ||
      seen.has(variable)
    )
      return undefined;
    seen.add(variable);
    at = unwrapped(variable.initializer);
  }
  return isObjectLiteralExpression(at) ? at : undefined;
}

/** Whole literal data is a definite non-callable alternative, even if it holds functions. */
function nonCallable(value: Node): boolean {
  return (
    isLiteralExpression(value) ||
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    [SyntaxKind.FalseKeyword, SyntaxKind.NullKeyword, SyntaxKind.TrueKeyword].includes(
      value.kind,
    ) ||
    (isIdentifier(value) && value.text === 'undefined' && readsGlobal(value))
  );
}

/** A literal object's own callable entries; arrows keep their separate lexical receiver. */
function functionsOf(property: ObjectLiteralElementLike): {
  readonly functions: readonly Node[];
  readonly unread: boolean;
} {
  if (isMethodDeclaration(property)) return { functions: [property], unread: false };
  let source: Expression | undefined;
  if (isPropertyAssignment(property)) source = property.initializer;
  else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
    source = property.name;
  if (source === undefined) return { functions: [], unread: false };
  const { functions, imports, opaque } = functionSources(source, [], 'complete', nonCallable);
  const own = functions.filter((fn) => !isArrowFunction(fn));
  FIELD_VALUES.set(own, source);
  return { functions: own, unread: opaque || imports.length > 0 };
}

/** The original data initializer of an effective method, preserved when its entry is copied or inherited. */
export function objectMethodValue(entry: Node | readonly Node[]): Expression | undefined {
  return FIELD_VALUES.get(entry);
}

interface Entries {
  readonly methods: Map<string, Node | readonly Node[]>;
  readonly known: Set<string>;
  readonly unread: Set<string>;
  readonly getters: Set<string>;
  wildcard: boolean;
  unreadGetter: boolean;
}

/** An unknown name can replace any earlier entry. */
function forgetKnownEntries(entries: Entries): void {
  entries.wildcard = true;
  entries.known.clear();
  entries.unread.clear();
}

/** An own entry, including a data shadow, replaces the preceding facts for its name. */
function setEntry(
  entries: Entries,
  key: string,
  functions: Node | readonly Node[],
  unread: boolean,
): void {
  entries.methods.set(key, functions);
  if (unread) {
    entries.known.delete(key);
    entries.unread.add(key);
  } else {
    entries.known.add(key);
    entries.unread.delete(key);
  }
}

/** Entries a source spread copies, or the uncertainty an opaque value introduces. */
function spreadEntries(value: Expression, entries: Entries, seen: Set<Node>): void {
  const literal = spreadLiteral(value);
  if (literal === undefined) {
    forgetKnownEntries(entries);
    return;
  }
  const spread = ownObjectMethods(literal, seen);
  if (methodUncertaintyOf(spread)?.known !== undefined) forgetKnownEntries(entries);
  for (const [key, functions] of spread) {
    entries.getters.delete(key);
    setEntry(entries, key, functions, unknownMethod(spread, key));
  }
}

/** Own accessor dispatch stays unresolved; a setter retains only its paired getter. */
function ownEntries(property: ObjectLiteralElementLike, key: string, entries: Entries): void {
  const hiddenGetter = entries.unreadGetter && !entries.known.has(key) && !entries.unread.has(key);
  if (
    isGetAccessorDeclaration(property) ||
    (isSetAccessorDeclaration(property) && (hiddenGetter || entries.getters.has(key)))
  ) {
    entries.getters.add(key);
    setEntry(entries, key, [], true);
    return;
  }
  entries.getters.delete(key);
  const { functions, unread } = functionsOf(property);
  setEntry(entries, key, functions, unread);
}

/** Source own entries in runtime order; spreading one copies none of its prototype. */
function ownObjectMethods(value: ObjectLiteralExpression, seen: Set<Node>): Methods {
  const cached = OWN_OBJECTS.get(value);
  if (cached !== undefined) return cached;
  const methods = new Map<string, Node | readonly Node[]>();
  const known = new Set<string>();
  if (seen.has(value)) {
    uncertainMethods(methods, known);
    return methods;
  }
  const entries: Entries = {
    methods,
    known,
    unread: new Set(),
    getters: new Set(),
    wildcard: false,
    unreadGetter: false,
  };
  const following = new Set([...seen, value]);
  for (const property of value.properties) {
    if (prototypeEntry(property)) continue;
    if (isSpreadAssignment(property)) {
      spreadEntries(property.expression, entries, following);
      continue;
    }
    const key = memberName(property.name);
    if (key === undefined) {
      forgetKnownEntries(entries);
      entries.unreadGetter ||= isGetAccessorDeclaration(property);
    } else {
      ownEntries(property, key, entries);
    }
  }
  uncertainMethods(methods, entries.wildcard ? known : undefined, entries.unread);
  OWN_OBJECTS.set(value, methods);
  return methods;
}

/** Only a noncomputed data entry named __proto__ sets an object literal's prototype. */
function prototypeEntry(node: Node): node is PropertyAssignment {
  return (
    isPropertyAssignment(node) &&
    !isComputedPropertyName(node.name) &&
    memberName(node.name) === '__proto__'
  );
}

/** A written literal prototype, or unresolved dispatch without inspecting a call's result. */
function prototypeMethods(value: ObjectLiteralExpression, seen: Set<Node>): Methods {
  const property = value.properties.find((each) => prototypeEntry(each));
  if (property === undefined || !prototypeEntry(property)) return new Map();
  const initial = unwrapped(property.initializer);
  if (initial.kind === SyntaxKind.NullKeyword) return new Map();
  const literal = spreadLiteral(initial, true);
  if (literal !== undefined) return objectMethods(literal, seen);
  const methods = new Map<string, Node | readonly Node[]>();
  uncertainMethods(methods, new Set());
  return methods;
}

/** Source prototype methods keep the actual receiver, while definite own entries shadow them. */
export function objectMethods(value: ObjectLiteralExpression, seen = new Set<Node>()): Methods {
  const cached = OBJECTS.get(value);
  if (cached !== undefined) return cached;
  if (seen.has(value)) {
    const unknown = new Map<string, Node | readonly Node[]>();
    uncertainMethods(unknown, new Set());
    return unknown;
  }
  const own = ownObjectMethods(value, seen);
  const inherited = prototypeMethods(value, new Set([...seen, value]));
  const methods = new Map(inherited);
  const inheritedState = methodUncertaintyOf(inherited);
  const known = methodUncertaintyOf(own)?.known ?? inheritedState?.known;
  const proven = known === undefined ? undefined : new Set(known);
  const unread = new Set(inheritedState?.unread);
  for (const [key, functions] of own) {
    methods.set(key, functions);
    if (unknownMethod(own, key)) {
      unread.add(key);
      proven?.delete(key);
    } else {
      unread.delete(key);
      proven?.add(key);
    }
  }
  uncertainMethods(methods, proven, unread);
  OBJECTS.set(value, methods);
  return methods;
}
