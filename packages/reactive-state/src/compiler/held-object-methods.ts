import {
  type Expression,
  isArrowFunction,
  isIdentifier,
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
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import {
  hasUnknownMethods,
  knownMethodNames,
  uncertainMethods,
  unknownMethod,
} from './method-uncertainty.ts';
import { readsBinding } from './scope.ts';
import { assignedTo, declaringOf, memberName } from './write-declarations.ts';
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
    /^const\s/u.test(node.parent.getText()) &&
    (!isVariableStatement(node.parent.parent) ||
      node.parent.parent.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) !== true)
  );
}

/** Every lexical use copies this literal's entries or, when allowed, selects it as a prototype. */
function stableAlias(variable: VariableDeclaration, seen: Set<Node>, prototype: boolean): boolean {
  const cache = prototype ? PROTOTYPES : STABLE;
  const cached = cache.get(variable);
  if (cached !== undefined) return cached;
  if (seen.has(variable) || !wholeConstant(variable) || !isIdentifier(variable.name)) return false;
  const following = new Set([...seen, variable]);
  let stable = assignedTo(variable).length === 0 && membersGiven(variable.name).length === 0;
  const pending: Node[] = [variable.getSourceFile()];
  for (let node = pending.pop(); stable && node !== undefined; node = pending.pop()) {
    if (
      node !== variable.name &&
      isIdentifier(node) &&
      node.text === variable.name.text &&
      readsBinding(node) &&
      declaringOf(node)?.variable === variable
    ) {
      stable = copiesEntries(node, following, prototype);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  cache.set(variable, stable);
  return stable;
}

/** A permitted copy, prototype selection, or another whole constant with the same restrictions. */
function copiesEntries(node: Node, seen: Set<Node>, prototype: boolean): boolean {
  const { at, parent } = useOf(node);
  return (
    (isSpreadAssignment(parent) && parent.expression === at) ||
    (prototype && prototypeEntry(parent) && parent.initializer === at) ||
    (wholeConstant(parent) &&
      isExpression(at) &&
      parent.initializer === at &&
      stableAlias(parent, seen, prototype))
  );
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
      !stableAlias(variable, new Set(), prototype) ||
      seen.has(variable)
    )
      return undefined;
    seen.add(variable);
    at = unwrapped(variable.initializer);
  }
  return isObjectLiteralExpression(at) ? at : undefined;
}

/** A literal object's own callable entries; arrows keep their separate lexical receiver. */
function functionsOf(property: ObjectLiteralElementLike): readonly Node[] {
  if (isMethodDeclaration(property)) return [property];
  let source: Expression | undefined;
  if (isPropertyAssignment(property)) source = property.initializer;
  else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
    source = property.name;
  if (source === undefined) return [];
  const functions = functionNodes(source).filter((fn) => !isArrowFunction(fn));
  FIELD_VALUES.set(functions, source);
  return functions;
}

/** The original data initializer of an effective method, preserved when its entry is copied or inherited. */
export function objectMethodValue(entry: Node | readonly Node[]): Expression | undefined {
  return FIELD_VALUES.get(entry);
}

interface Entries {
  readonly methods: Map<string, Node | readonly Node[]>;
  readonly known: Set<string>;
  readonly getters: Set<string>;
  opaque: boolean;
}

/** Entries a source spread copies, or the uncertainty an opaque value introduces. */
function spreadEntries(value: Expression, entries: Entries, seen: Set<Node>): void {
  const literal = spreadLiteral(value);
  if (literal === undefined) {
    entries.opaque = true;
    entries.known.clear();
    return;
  }
  const spread = ownObjectMethods(literal, seen);
  if (hasUnknownMethods(spread)) {
    entries.opaque = true;
    entries.known.clear();
  }
  for (const [key, functions] of spread) {
    entries.getters.delete(key);
    entries.methods.set(key, functions);
    if (!unknownMethod(spread, key)) entries.known.add(key);
  }
}

/** Own accessor dispatch stays unresolved; a setter retains only its paired getter. */
function ownEntries(property: ObjectLiteralElementLike, key: string, entries: Entries): void {
  if (isGetAccessorDeclaration(property)) {
    entries.getters.add(key);
    entries.methods.set(key, []);
    entries.known.delete(key);
    entries.opaque = true;
  } else if (!isSetAccessorDeclaration(property) || !entries.getters.has(key)) {
    entries.getters.delete(key);
    entries.methods.set(key, functionsOf(property));
    entries.known.add(key);
  }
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
  const entries: Entries = { methods, known, getters: new Set(), opaque: false };
  const following = new Set([...seen, value]);
  for (const property of value.properties) {
    if (prototypeEntry(property)) continue;
    if (isSpreadAssignment(property)) {
      spreadEntries(property.expression, entries, following);
      continue;
    }
    const key = memberName(property.name);
    if (key === undefined) {
      entries.opaque = true;
      known.clear();
    } else {
      ownEntries(property, key, entries);
    }
  }
  if (entries.opaque) uncertainMethods(methods, known);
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
  for (const [key, functions] of own) methods.set(key, functions);
  if (hasUnknownMethods(own) || hasUnknownMethods(inherited)) {
    const known = new Set(knownMethodNames(own));
    if (!hasUnknownMethods(own)) {
      for (const key of knownMethodNames(inherited)) known.add(key);
    }
    uncertainMethods(methods, known);
  }
  OBJECTS.set(value, methods);
  return methods;
}
