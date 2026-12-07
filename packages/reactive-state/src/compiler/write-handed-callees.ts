import {
  type BindingName,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type ObjectLiteralElementLike,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import { functionSources } from './cross-functions.ts';
import { importedClasses } from './cross-imported-classes.ts';
import { localClasses } from './cross-inheritance.ts';
import { methodsAt } from './cross-methods.ts';
import { importedNativePath } from './cross-native-callables.ts';
import { importedCallableSourcesBounded } from './cross-write-returns.ts';
import type { Held, WriteReading } from './cross-write-types.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { isListingMethod } from './native-member-values.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { constantValue } from './numbers.ts';
import { bindingIdentifiers } from './scope.ts';
import { isScript } from './typescript.ts';
import { takenApart } from './write-binding-paths.ts';
import { assignedTo, declaringOf, type Keys } from './write-declarations.ts';
import {
  type Alternatives,
  alternativesOf,
  heldConstant,
  importedValue,
  isLibraryImport,
  PRIMITIVES,
} from './write-handed-alternatives.ts';
import { boundActuals, exposedReceiver } from './write-handed-bound.ts';
import { exposedHeld, exposedImportedReceiver } from './write-handed-exposure.ts';
import { type Callees, type Resolved, sameNode } from './write-handed-formals.ts';
import { outsideOf, type Sight } from './write-handed-importers.ts';
import { isLanguageMethod } from './write-handed-methods.ts';
import { isNativeMethod } from './write-handed-native-instances.ts';
import { nativeOpen } from './write-handed-native-open.ts';
import { passedOn } from './write-handed-passed-on.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { givenOn, prototypeLacks } from './write-handed-prototypes.ts';
import { memberReplaced, nativeShadowed } from './write-handed-replaced.ts';
import { NO_METHODS, thisMethods, type ThisMethods } from './write-handed-this.ts';
import { memberName } from './write-member-names.ts';
import { callsRequire, isImport, requireSpecifier } from './write-module-loads.ts';

/**
 * How a call's callee resolves for what it hands on (`write-handed-values.ts`): the functions of
 * the application's it may run — through its imports, an object's or a class's methods, those of
 * the class around `this` and `super` — and, where it names none, whether it may still be one the
 * compile does not read (`unknownCallee`) rather than the language's or a library's. A callee that
 * may be one of several values — a condition's branches, a logical operand, what the code assigns a
 * variable again, a formal's default and what a call hands it, a member of an object the code writes
 * and what code assigns it later — resolves as each (`write-handed-alternatives.ts`).
 */

/** How a call's callee resolves, with the modules it reads by. */
export interface HandedCallees extends Callees {
  readonly reading: WriteReading;
}

/** How many receivers, answers and aliases `unknownCallee` reads a callee through. */
const STEPS = 64;

/** What a step of `unknownCallee` found: what it reads next, or whether the callee may be the application's. */
interface Step {
  readonly next?: Expression;
  readonly unknown: boolean;
}

/** The members `unknownCallee` reads off what it reads, the one it reads first last. */
type MutableKeys = (string | undefined)[];

const KNOWN: Step = { unknown: false };
const UNKNOWN: Step = { unknown: true };

/** The step that reads `at` next. */
function onTo(at: Expression): Step {
  return { next: unwrapped(at), unknown: false };
}

/** How the calls of the modules `reading` reads resolve: through their imports, to what they declare. */
export function handedCallees(reading: WriteReading, files?: readonly string[]): HandedCallees {
  // What other modules do with what a module declares is read where all of them are named.
  const sight: Sight = { reading, files };
  // The callees being resolved, by the members taken off them: one met again within its own
  // resolution — what it is handed to, read to tell whether that may replace it — may be anything.
  const resolving = new Map<Node, Set<string>>();
  // Whether code may change what a constructor of the language's gives its instances, by its name.
  const opened = new Map<string, boolean>();
  const callees: HandedCallees = {
    reading,
    importedReceiver: (name, method) => importedReceiver(name, method, sight, callees),
    classesOf: (callee) => [...localClasses(callee), ...importedClasses(callee, reading)],
    classesAlone: (callee) => classesAlone(callee, callees, sight),
    replacedOn: (fn, name) => memberReplaced(fn, name, sight),
    nativeShadowed: (fn, name, at) => nativeShadowed(fn, name, at, sight),
    nativeOpen: (name, localFile) => {
      const local = sight.files === undefined && localFile !== undefined;
      const key = local ? `${localFile}\0${name}` : name;
      const known = opened.get(key);
      if (known !== undefined) return known;
      const open = nativeOpen(name, local ? { reading, files: [localFile] } : sight);
      opened.set(key, open);
      return open;
    },
    givenOn: (made, name, statics) => givenOn(made, name, statics, sight),
    nativePathOf: (callee) =>
      nativeCallableSource(callee).path?.join('.') ?? importedNativePath(callee, reading),
    functionsOf: (callee, keys) => {
      const asked = JSON.stringify(keys);
      const pending = resolving.get(callee) ?? new Set<string>();
      if (pending.has(asked)) return { functions: [], unread: true };
      pending.add(asked);
      resolving.set(callee, pending);
      try {
        return resolvedAlternatives(callee, keys, callees, sight);
      } finally {
        pending.delete(asked);
      }
    },
  };
  return callees;
}

/** Ignore the very handoff being analyzed while retaining other escapes and member replacements. */
function importedReceiver(
  name: Identifier,
  method: string,
  sight: Sight,
  callees: Callees,
): Expression | undefined {
  if (declaringOf(name)?.imported === undefined || sight.files === undefined) return undefined;
  const exposedOutside = (binding: Identifier): boolean => {
    const outside = outsideOf(binding, sight, name);
    return (
      outside.open ||
      outside.given.some(({ path }) => {
        const [key] = path;
        return key === undefined || key === method || key === 'constructor' || key === '__proto__';
      })
    );
  };
  if (exposedOutside(name)) return undefined;
  const actual = importedValue(name, sight.reading);
  if (
    actual !== undefined &&
    isIdentifier(actual) &&
    exposedImportedReceiver(actual, method, callees, exposedOutside)
  )
    return undefined;
  return actual !== undefined && isExpression(actual) ? actual : undefined;
}

/**
 * How `callee`, with `keys` taken off it, resolves through every value it may be
 * (`alternativesOf`): unread where code may have replaced it through a name it was read through
 * (`exposedHeld`).
 */
function resolvedAlternatives(
  callee: Expression,
  keys: Keys,
  callees: HandedCallees,
  sight: Sight,
): Resolved {
  const alternatives = alternativesOf(callee, keys, sight);
  if (alternatives === undefined) return { ...resolvedAs(callee, keys, callees), unread: true };
  const { values, functions, formals, idle } = alternatives;
  const running = values.length + functions.length + formals.length;
  // Code a name it was read through is handed to may have replaced it, as of several.
  const exposed = alternatives.held.some((each) => exposedHeld(each, callees));
  // None a call runs — a primitive, `void`, a member nothing supplies — runs no code.
  if (running === 0) return { functions: [], unread: exposed, idle: idle > 0 && !exposed };
  // Methods alone, of objects the code writes, as written: those.
  if (values.length === 0 && formals.length === 0) return { functions, unread: exposed };
  // One value: as it resolves itself, through what holds it.
  if (running + idle < 2) {
    const one = resolvedAs(callee, keys, callees);
    return exposed ? { ...one, unread: true } : one;
  }
  return resolvedOfEach(alternatives, callees);
}

/**
 * Whether every value `callee` may be (`alternativesOf`) is a class the compile reads, as it is: no
 * formal, no method, none it reads a member off, none that is no class of the application's.
 */
function classesAlone(callee: Expression, callees: HandedCallees, sight: Sight): boolean {
  const alternatives = alternativesOf(callee, [], sight);
  if (alternatives === undefined) return false;
  const { values, functions, formals } = alternatives;
  if (functions.length > 0 || formals.length > 0) return false;
  return values.every(
    ({ value, keys }) => keys.length === 0 && callees.classesOf(value).length > 0,
  );
}

/**
 * How `callee`, with `keys` taken off it, resolves as one value: the functions of the application's
 * it may run — through its imports, an object's or a class's methods, those of the class around
 * `this` and `super`, and of itself, what a call answers, a descriptor's `value` — and, where it
 * names none, whether it may still be one the compile does not read (`unknownCallee`).
 */
function resolvedAs(callee: Expression, keys: Keys, callees: HandedCallees): Resolved {
  const formal = calledFormal(callee, keys);
  return formal === undefined
    ? resolvedSources(callee, keys, callees)
    : formalResolved(formal, callees);
}

/** How `callee`, no formal called as it is, resolves as one value (`resolvedAs`). */
function resolvedSources(callee: Expression, keys: Keys, callees: HandedCallees): Resolved {
  const from = callee.getSourceFile().fileName;
  const sources = functionSources(callee, keys);
  const imported = sources.imports.map((edge) =>
    importedCallableSourcesBounded(edge, from, callees.reading),
  );
  const whole = keys.length === 0;
  const methods = whole ? receiverMethods(callee, callees) : NO_METHODS;
  const found = new Set<Node>(sources.functions);
  for (const each of imported) for (const fn of each.functions) found.add(fn);
  for (const fn of methods.functions) found.add(fn);
  const passed = passedOn(callee, callees, whole);
  for (const fn of passed.functions) found.add(fn);
  const functions = [...found];
  const overflow = imported.some((each) => each.overflow);
  // A method looked up on a receiver code may have handed on may have been replaced there.
  const replaced = methods.open || (methods.functions.length > 0 && exposedReceiver(callee));
  // What an answer or a descriptor holds beside the functions found may be what the compile does not read.
  const unread =
    overflow ||
    replaced ||
    passed.unread ||
    (functions.length === 0 && unknownCallee(callee, callees, keys));
  return { functions, unread };
}

/** The formals `formalStep` is reading what they hold of: one met again is taken for the application's. */
const BINDING = new Set<ParameterDeclaration>();

/** The formal `callee` names where a call calls it as it is, and no code assigns it. */
function calledFormal(callee: Expression, keys: Keys): ParameterDeclaration | undefined {
  const at = unwrapped(callee);
  if (keys.length > 0 || !isIdentifier(at)) return undefined;
  const declaration = frameDeclarationOf(at);
  if (declaration === undefined || !isParameterDeclaration(declaration)) return undefined;
  return assignedTo(declaration, at).length === 0 ? declaration : undefined;
}

/**
 * What a formal may run: the functions what each call in sight hands it resolves to
 * (`boundActuals`); unread where code out of sight may call its function, or a call hands it what
 * the compile does not read — of one it is resolving again, too. Of the `resolve` or `reject` a
 * native Promise hands its executor, none of the application's.
 */
function formalResolved(formal: ParameterDeclaration, callees: HandedCallees): Resolved {
  if (isExecutorFormal(formal, callees)) return { functions: [], unread: false };
  const actuals = BINDING.has(formal) ? undefined : boundActuals(formal, callees);
  if (actuals === undefined) return { functions: [], unread: true };
  BINDING.add(formal);
  try {
    const found = new Set<Node>();
    let unread = false;
    for (const actual of actuals) {
      const each = callees.functionsOf(actual, []);
      for (const fn of each.functions) found.add(fn);
      unread ||= each.unread;
    }
    return { functions: [...found], unread };
  } finally {
    BINDING.delete(formal);
  }
}

/** The values `resolvedOfEach` is resolving: one met again stands on itself, and may be anything. */
const RESOLVING = new Set<Node>();

/**
 * How a callee of several values, `alternatives`, resolves: every function each value may run, as
 * it resolves itself (`resolvedAs`), and each method an object it may be a member of holds; unread
 * where any value, or what a call hands a formal it may be, may be code the compile does not read,
 * or where code such an object is handed to through any name it was read through may have
 * replaced such a method (`exposedHeld`).
 */
function resolvedOfEach(alternatives: Alternatives, callees: HandedCallees): Resolved {
  const found = new Set<Node>(alternatives.functions);
  let unread =
    alternatives.held.some((each) => exposedHeld(each, callees)) ||
    alternatives.formals.some(
      ({ formal, keys }) => formalStep(formal, callees, keys.length > 0, false).unknown,
    );
  for (const { value, keys } of alternatives.values) {
    if (RESOLVING.has(value)) {
      unread = true;
      continue;
    }
    RESOLVING.add(value);
    try {
      const each = resolvedAs(value, keys, callees);
      for (const fn of each.functions) found.add(fn);
      unread ||= each.unread;
    } finally {
      RESOLVING.delete(value);
    }
  }
  return { functions: [...found], unread };
}

/**
 * The methods of the application's a member callee names on what it is called on: of the class
 * around `this` or `super`, and its bases (`thisMethods`); otherwise as the write scan reads a
 * receiver's methods (`methodsAt`).
 */
function receiverMethods(callee: Expression, callees: Callees): ThisMethods {
  const at = unwrapped(callee);
  if (!isPropertyAccessExpression(at) && !isElementAccessExpression(at)) return NO_METHODS;
  const name = frameMemberName(at);
  if (name === undefined) return NO_METHODS;
  const receiver = unwrapped(at.expression);
  if (receiver.kind === SyntaxKind.ThisKeyword || receiver.kind === SyntaxKind.SuperKeyword)
    return thisMethods(at, receiver.kind === SyntaxKind.SuperKeyword, name, callees);
  const reading = {
    bases: (base: Expression) => callees.classesOf(base),
    classes: (made: Expression) => callees.classesOf(made),
  };
  return { functions: methodsAt(receiver, [], reading).get(name) ?? [], open: false };
}

/** Whether `formal` is the `resolve` or `reject` a native Promise hands the executor it constructs with. */
function isExecutorFormal(formal: ParameterDeclaration, callees: Callees): boolean {
  let executor: Node = formal.parent;
  while (isParenthesizedExpression(executor.parent)) executor = executor.parent;
  const made = executor.parent;
  return (
    isNewExpression(made) &&
    sameNode(made.arguments?.[0], executor) &&
    callees.nativePathOf(made.expression) === 'Promise'
  );
}

/**
 * What a formal holds, as `unknownCallee` reads it: the `resolve` and `reject` a native Promise
 * hands its executor, or, where every call of its function is in sight (`boundActuals`), what those
 * calls hand it — and its default, but where `fallback` is off, as a value read of its own — each
 * read the same way.
 */
function formalStep(
  formal: ParameterDeclaration,
  callees: HandedCallees,
  member: boolean,
  fallback = true,
): Step {
  if (isExecutorFormal(formal, callees)) return KNOWN;
  if (BINDING.has(formal)) return UNKNOWN;
  const actuals = boundActuals(formal, callees);
  const bound = fallback ? actuals : actuals?.filter((each) => each !== formal.initializer);
  // A method of what it is handed is no callee `unknownCallee` reads it for.
  if (bound === undefined || (member && bound.length > 0)) return UNKNOWN;
  BINDING.add(formal);
  try {
    return bound.some((actual) => unknownCallee(actual, callees)) ? UNKNOWN : KNOWN;
  } finally {
    BINDING.delete(formal);
  }
}

/** Whether `value` is one the code writes of the language's own: an array, an object, text, a number. */
function isLiteral(value: Node): boolean {
  return (
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isTemplateExpression(value) ||
    isNumericLiteral(value) ||
    isRegularExpressionLiteral(value)
  );
}

/**
 * What `name` holds, as `unknownCallee` reads it next: a global's, an import's, a declaration's —
 * what a pattern takes of its initializer (`patternStep`); unknown of one the code assigns again.
 */
function nameStep(name: Identifier, callees: HandedCallees, keys: MutableKeys): Step {
  if (globalOf(name) !== undefined) return KNOWN;
  const declaration = frameDeclarationOf(name);
  if (declaration === undefined) {
    if (isLibraryImport(name, callees.reading)) return KNOWN;
    // An import holds what its module's constant holds, read on as a local constant is.
    const held = heldConstant(name, callees.reading);
    return held === undefined ? UNKNOWN : onTo(held);
  }
  if (assignedTo(declaration, name).length > 0 || loopAssigned(declaration)) return UNKNOWN;
  if (isParameterDeclaration(declaration)) return formalStep(declaration, callees, keys.length > 0);
  // A member of a class's prototype no class of its line declares, which no code gives it, is none.
  const [member, prototype] = keys;
  const lacked = keys.length === 2 && prototype === 'prototype' && member !== undefined;
  if (lacked && isClassDeclaration(declaration) && prototypeLacks(declaration, member, callees))
    return KNOWN;
  if (!isVariableDeclaration(declaration) || declaration.initializer === undefined) return UNKNOWN;
  return isIdentifier(declaration.name)
    ? onTo(declaration.initializer)
    : patternStep(declaration.name, name, declaration.initializer, keys);
}

/**
 * What a name a variable's pattern binds holds, as `unknownCallee` reads it next: the member of the
 * initializer the pattern takes it by, `run` of `{ run }`; unknown past a rest or a default.
 */
function patternStep(
  pattern: BindingName,
  name: Identifier,
  value: Expression,
  keys: MutableKeys,
): Step {
  const bound = bindingIdentifiers(pattern).find((each) => each.text === name.text);
  if (bound === undefined) return UNKNOWN;
  for (let at: Node = bound.parent; at !== pattern.parent; at = at.parent) {
    if (isBindingElement(at) && (at.dotDotDotToken !== undefined || at.initializer !== undefined))
      return UNKNOWN;
  }
  keys.push(...takenApart(pattern, name.text).keys.toReversed());
  return onTo(value);
}

/**
 * What a call answers, as `unknownCallee` reads it: a module `import()` or `require` loads
 * (`loadStep`), an application function's answer.
 */
function callStep(at: CallExpression, callees: HandedCallees): Step {
  if (loadsModule(at)) return loadStep(at, callees);
  const answering = callees.functionsOf(at.expression, []);
  return answering.unread || answering.functions.length > 0 || !handedInert(at, callees)
    ? UNKNOWN
    : onTo(at.expression);
}

/** Whether `at` loads a module as it runs: `import()`, or a call of the native `require`. */
function loadsModule(at: Node): boolean {
  return isImport(at) || callsRequire(at);
}

/**
 * What a module `at`, an `import()` or a call of the native `require`, loads holds, as
 * `unknownCallee` reads it: none of the application's functions of a library's module by a
 * specifier written as text; any of a module of the application's, or of one by a specifier the
 * code computes.
 */
function loadStep(at: CallExpression, callees: HandedCallees): Step {
  const specifier = isImport(at) ? at.arguments[0] : requireSpecifier(at);
  const value = specifier === undefined ? undefined : unwrapped(specifier);
  const written =
    value !== undefined && (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value));
  const from = at.getSourceFile().fileName;
  return written && callees.reading.targetOf(value.text, from) === undefined ? KNOWN : UNKNOWN;
}

/** What a construction makes, as `unknownCallee` reads it: an instance of the application's, or what its callee is. */
function madeStep(at: NewExpression, callees: HandedCallees): Step {
  const made = callees.functionsOf(at.expression, []);
  const classes = callees.classesOf(at.expression);
  return made.unread || classes.length > 0 || made.functions.length > 0 || !handedInert(at, callees)
    ? UNKNOWN
    : onTo(at.expression);
}

/**
 * Whether a call or a construction of the language's or a library's is handed none of the
 * application's functions, which what it answers may hold — `bind`, `Reflect.get`, a descriptor's
 * `value`, a wrapper: its receiver and its arguments are each `inert`.
 */
function handedInert(at: CallExpression | NewExpression, callees: HandedCallees): boolean {
  const callee = unwrapped(at.expression);
  const receiver =
    isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
      ? [callee.expression]
      : [];
  return [...receiver, ...(at.arguments ?? [])].every((each) => inert(each, callees));
}

/**
 * Whether `value` holds none of the application's functions: a primitive, a constant of one, a
 * global or a value of the language's, or an array or an object the code writes of these alone.
 */
function inert(value: Expression, callees: HandedCallees): boolean {
  const at = unwrapped(value);
  if (PRIMITIVES.has(at.kind) || isPrimitiveConstant(at, callees.reading)) return true;
  if (globalOf(at) !== undefined || callees.nativePathOf(at) !== undefined) return true;
  if (isArrayLiteralExpression(at)) return at.elements.every((each) => inert(each, callees));
  return (
    isObjectLiteralExpression(at) &&
    at.properties.every((each) => isPropertyAssignment(each) && inert(each.initializer, callees))
  );
}

/** What `at`, a callee or what it is read off, holds, as `unknownCallee` reads it next. */
function nextStep(at: Expression, callees: HandedCallees, keys: MutableKeys): Step {
  // A method of one of the language's own objects the code makes (`write-handed-native-instances.ts`).
  if (keys.length === 1 && isNativeMethod(at, keys[0] ?? '', callees)) return KNOWN;
  if (keys.length > 0 && (isObjectLiteralExpression(at) || isArrayLiteralExpression(at)))
    return literalStep(at, keys.pop());
  if (isLiteral(at)) return literalCallee(at, keys);
  if (callees.nativePathOf(at) !== undefined) return KNOWN;
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    const name = frameMemberName(at);
    // An array's or text's own method, by its name, whatever it is called on.
    if (keys.length === 0 && isLanguageMethod(name) && !isLiteral(unwrapped(at.expression)))
      return KNOWN;
    keys.push(name);
    return onTo(at.expression);
  }
  if (isAwaitExpression(at)) return onTo(at.expression);
  if (isCallExpression(at)) return callStep(at, callees);
  if (isNewExpression(at)) return madeStep(at, callees);
  return isIdentifier(at) ? nameStep(at, callees, keys) : UNKNOWN;
}

/** A literal may inherit an application-supplied method; only its native member names are known. */
function literalCallee(value: Expression, keys: Keys): Step {
  const [member] = keys;
  if (keys.length === 0) return KNOWN;
  if (member === undefined || keys.length !== 1) return UNKNOWN;
  if (member === 'valueOf' || member === 'toString') return KNOWN;
  if (isRegularExpressionLiteral(value))
    return member === 'exec' || member === 'test' || member === 'compile' ? KNOWN : UNKNOWN;
  if (
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isTemplateExpression(value)
  )
    return isListingMethod('String', member) ? KNOWN : UNKNOWN;
  return KNOWN;
}

/** Whether `member` may supply members an object does not write: a spread, a `__proto__`. */
function inherited(member: ObjectLiteralElementLike): boolean {
  if (isSpreadAssignment(member)) return true;
  return isPropertyAssignment(member) && memberName(member.name) === '__proto__';
}

/**
 * The member `key` of `at`, an object or an array the code writes, as `unknownCallee` reads it next:
 * what a member or an element is written as; none — which no call runs — of one it lacks, but
 * where a spread or a `__proto__` may supply it; unknown of a key it cannot read, a method or an
 * accessor its own walk did not name.
 */
function literalStep(at: Expression, key: string | undefined): Step {
  if (key === undefined) return UNKNOWN;
  if (isArrayLiteralExpression(at)) {
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index < 0) return KNOWN;
    const ahead = at.elements.slice(0, index + 1);
    if (ahead.some((each) => isSpreadElement(each))) return UNKNOWN;
    const element = at.elements[index];
    return element === undefined ? KNOWN : onTo(element);
  }
  if (!isObjectLiteralExpression(at)) return UNKNOWN;
  const members = at.properties;
  const inherits = members.some((each) => inherited(each));
  const member = members.findLast(
    (each) => !isSpreadAssignment(each) && memberName(each.name) === key,
  );
  if (member === undefined) return inherits ? UNKNOWN : KNOWN;
  if (isPropertyAssignment(member)) return onTo(member.initializer);
  return isShorthandPropertyAssignment(member) && isIdentifier(member.name)
    ? onTo(member.name)
    : UNKNOWN;
}

/**
 * Whether `callee`, which names no function the compile reads, may still be one of the
 * application's: what a formal holds — but the `resolve` and `reject` a native Promise hands its
 * executor, and what the calls in sight of its function hand it, where they are all the calls of it
 * and hand none of these (`formalStep`) — or a method of it, but of what the language hands it or
 * of what no call hands; what a name the code assigns again holds; a method of `this`, of `super`, of
 * a module's export that is no value of the language's, or of what a function or a class of the
 * application's answers or makes, or what a module `import()` loads holds — any, of a specifier the
 * code computes. Not the language's own function, through an alias or an import
 * (`nativePathOf`), a library's, a global's, a method of a value of the language's the code writes
 * — an array, an object, text — or of what a call or a construction of the language's or a
 * library's answers where it is handed none of the application's functions (`handedInert`), or a
 * method by the name of one of the language's array and text methods (`isLanguageMethod`).
 */
function unknownCallee(callee: Expression, callees: HandedCallees, taken: Keys = []): boolean {
  let at: Expression = unwrapped(callee);
  // The members read off `at` on the way to the callee, the one read off it first last.
  const keys: MutableKeys = taken.toReversed();
  for (let steps = 0; steps < STEPS; steps += 1) {
    const step = nextStep(at, callees, keys);
    if (step.next === undefined) return step.unknown;
    at = step.next;
  }
  return true;
}

/** A `const`'s initializer, as `constantValue` reads the names a constant is made of. */
const resolveConstant = (name: Identifier): Expression | undefined => constantInitializer(name);

/** Whether `declared` — a name a module declares, or a value it exports — holds a constant of a primitive. */
function isPrimitiveDeclared(declared: Node): boolean {
  if (isIdentifier(declared)) {
    const initializer = constantInitializer(declared);
    return initializer !== undefined && constantValue(initializer, resolveConstant) !== undefined;
  }
  return isExpression(declared) && constantValue(declared, resolveConstant) !== undefined;
}

/** Whether `value` is a constant of a primitive — text, a number — into which nothing writes. */
export function isPrimitiveConstant(value: Expression, reading: WriteReading): boolean {
  if (constantValue(value, resolveConstant) !== undefined) return true;
  const at = unwrapped(value);
  if (!isIdentifier(at) || frameDeclarationOf(at) !== undefined) return false;
  if (isLibraryImport(at, reading)) return false;
  const declared = importedValue(at, reading);
  return declared !== undefined && isPrimitiveDeclared(declared);
}

/** Whether `held`, what a write reaches, is a constant of a primitive its module declares. */
export function isPrimitiveHeld(held: Held, reading: WriteReading): boolean {
  if (held.path.length > 0 || !isScript(held.holder)) return false;
  const source = reading.parse(held.holder);
  const declared = declaredName(source, held.name) ?? exportedValue(source, held.name);
  return declared !== undefined && isPrimitiveDeclared(declared);
}
