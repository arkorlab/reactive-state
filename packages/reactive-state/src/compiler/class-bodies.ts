import {
  type ClassLikeDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isVariableDeclaration,
  type MethodDeclaration,
  type Node,
  type SetAccessorDeclaration,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { methodsWithBases } from './cross-inheritance.ts';
import { declarationOf } from './framed.ts';
import { type BaseReading, receiverMethods } from './held-methods.ts';

/**
 * What a class runs as code calls what names it: the constructors of a class constructed — its own,
 * or, of a class that declares none, its base's (`class Sub extends Put {}`) — and its base's of a
 * `super(…)`; the method a call names of a class (`Local.put(…)`, a static method, its bases' too),
 * of what a class makes (`new Local().put(…)`), of the class a method of it runs for (`this.put(…)`)
 * — and of each class that extends it, whose method of the name runs of what that class makes — and
 * of its base (`super.put(…)`). And the methods of the code's a constructor of the language's calls
 * of what it makes (`dispatchedOf`): a `Set`'s `add` of each element it is handed, a `Map`'s `set`.
 */

/** The classes `value` may name: of the module's own, or another's it imports. */
export type ClassesOf = (value: Expression) => readonly ClassLikeDeclaration[];

/** The classes the walk reads that extend `declared`, through others too. */
type SubclassesOf = (declared: ClassLikeDeclaration) => readonly ClassLikeDeclaration[];

/** How the walk reads classes: what a value names, and what extends a class. */
export interface ClassReading {
  readonly classesOf: ClassesOf;
  readonly subclassesOf: SubclassesOf;
}

/** What `declared` extends, as the code writes it. */
function extendsOf(declared: ClassLikeDeclaration): Expression | undefined {
  const clause = declared.heritageClauses?.find((each) => each.token === SyntaxKind.ExtendsKeyword);
  const [type] = clause?.types ?? [];
  return type !== undefined && isExpressionWithTypeArguments(type) ? type.expression : undefined;
}

/** The classes `declared` extends. */
function basesOf(
  declared: ClassLikeDeclaration,
  classesOf: ClassesOf,
): readonly ClassLikeDeclaration[] {
  const value = extendsOf(declared);
  return value === undefined ? [] : classesOf(value);
}

/** The classes `sourceFile` declares, of declarations and expressions both. */
function classesIn(sourceFile: SourceFile): readonly ClassLikeDeclaration[] {
  const found: ClassLikeDeclaration[] = [];
  const visit = (node: Node): void => {
    if (isClassDeclaration(node) || isClassExpression(node)) {
      found.push(node);
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  return found;
}

/** Each class of `sourceFiles` by the classes that extend it directly (see `subclassesIn`). */
export function extendingIn(
  sourceFiles: readonly SourceFile[],
  classesOf: ClassesOf,
): ReadonlyMap<ClassLikeDeclaration, readonly ClassLikeDeclaration[]> {
  const extending = new Map<ClassLikeDeclaration, ClassLikeDeclaration[]>();
  for (const sourceFile of sourceFiles) {
    for (const declared of classesIn(sourceFile)) {
      for (const base of basesOf(declared, classesOf)) {
        extending.set(base, [...(extending.get(base) ?? []), declared]);
      }
    }
  }
  return extending;
}

/** The classes that extend `declared`, through others too, as `extending` reads each directly. */
export function subclassesIn(
  extending: ReadonlyMap<ClassLikeDeclaration, readonly ClassLikeDeclaration[]>,
  declared: ClassLikeDeclaration,
): readonly ClassLikeDeclaration[] {
  const found: ClassLikeDeclaration[] = [];
  const seen = new Set([declared]);
  let pending: readonly ClassLikeDeclaration[] = [declared];
  while (pending.length > 0) {
    const next: ClassLikeDeclaration[] = [];
    for (const each of pending) {
      const subclasses = (extending.get(each) ?? []).filter((sub) => !seen.has(sub));
      for (const sub of subclasses) {
        seen.add(sub);
      }
      found.push(...subclasses);
      next.push(...subclasses);
    }
    pending = next;
  }
  return found;
}

/** The constructors `classes` run as each is made (see above). */
function constructorsOf(
  classes: readonly ClassLikeDeclaration[],
  classesOf: ClassesOf,
): readonly Node[] {
  const found: Node[] = [];
  const seen = new Set<ClassLikeDeclaration>();
  let pending = classes;
  while (pending.length > 0) {
    const next: ClassLikeDeclaration[] = [];
    for (const each of pending) {
      if (seen.has(each)) {
        continue;
      }
      seen.add(each);
      const own = each.members.filter((member) => isConstructorDeclaration(member));
      found.push(...own);
      next.push(...(own.length === 0 ? basesOf(each, classesOf) : []));
    }
    pending = next;
  }
  return found;
}

/** Whether `member`, a class's, is static. */
function isStatic(member: Node): boolean {
  const { modifiers } = member as { readonly modifiers?: readonly Node[] };
  return modifiers?.some((each) => each.kind === SyntaxKind.StaticKeyword) === true;
}

/** Whether `node` is a method or an accessor of an object the code writes. */
function isObjectMember(
  node: Node,
): node is GetAccessorDeclaration | MethodDeclaration | SetAccessorDeclaration {
  return (
    (isMethodDeclaration(node) ||
      isGetAccessorDeclaration(node) ||
      isSetAccessorDeclaration(node)) &&
    isObjectLiteralExpression(node.parent)
  );
}

/**
 * The class whose `this` `node` — a `this` or a `super` — reads, and whether of a static member of
 * it or a static block: the nearest class around it, past the arrows that keep the `this` around them; none past a
 * function of its own, nor past a method or an accessor of an object, whose `this` is what it is called on —
 * but for its computed name, which runs as the object is made, with the `this` around it.
 */
function enclosingClass(
  node: Node,
): { readonly declared: ClassLikeDeclaration; readonly statics: boolean } | undefined {
  let statics = false;
  for (let at = node.parent, from = node; !isSourceFile(at); from = at, at = at.parent) {
    if (isClassDeclaration(at) || isClassExpression(at)) {
      return { declared: at, statics };
    }
    if (
      isFunctionDeclaration(at) ||
      isFunctionExpression(at) ||
      (isObjectMember(at) && from !== at.name)
    ) {
      return undefined;
    }
    // A static block's `this` is the class, as a static member's is.
    if (!isArrowFunction(at) && (isClassDeclaration(at.parent) || isClassExpression(at.parent))) {
      statics = isStatic(at) || isClassStaticBlockDeclaration(at);
    }
  }
  return undefined;
}

/**
 * The class what `name` holds is an instance of, where its declaration — through the names it is
 * given of — makes one: `Maker` of `const maker = new Maker()`.
 */
function madeBy(name: Expression): Expression | undefined {
  let value = unwrapped(name);
  const seen = new Set<Node>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const declared = declarationOf(value);
    const initializer =
      declared !== undefined && isVariableDeclaration(declared) ? declared.initializer : undefined;
    if (initializer === undefined) {
      return undefined;
    }
    value = unwrapped(initializer);
  }
  return isNewExpression(value) ? value.expression : undefined;
}

/**
 * The classes `receiver` holds the methods of, and whether as statics (see above): of a `this`, the
 * class it is of and each that extends it.
 */
function receiverClasses(
  receiver: Expression,
  { classesOf, subclassesOf }: ClassReading,
): { readonly classes: readonly ClassLikeDeclaration[]; readonly statics: boolean } {
  const at = unwrapped(receiver);
  if (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword) {
    const around = enclosingClass(at);
    if (around === undefined) {
      return { classes: [], statics: false };
    }
    const classes =
      at.kind === SyntaxKind.SuperKeyword
        ? basesOf(around.declared, classesOf)
        : [around.declared, ...subclassesOf(around.declared)];
    return { classes, statics: around.statics };
  }
  const made = isNewExpression(at) ? at.expression : madeBy(at);
  return made === undefined
    ? { classes: classesOf(at), statics: true }
    : { classes: classesOf(made), statics: false };
}

/**
 * The methods named `name` of what `classes` make — of the classes themselves, as `statics` says —
 * their bases' among them: of the class `classesOf` reads an extends value as first, and of every
 * chain of the classes the value may name (`methodsWithBases`), which reads no base a pattern
 * assigns.
 */
function methodsOf(
  classes: readonly ClassLikeDeclaration[],
  { name, statics }: { readonly name: string; readonly statics: boolean },
  classesOf: ClassesOf,
): readonly Node[] {
  const first: BaseReading = (value) => ({ declared: classesOf(value)[0] });
  const found = new Set<Node>();
  for (const each of classes) {
    const chains = [
      receiverMethods(each, statics, first),
      ...methodsWithBases((base) => [receiverMethods(each, statics, base)], classesOf),
    ];
    for (const chain of chains) {
      const methods = chain.get(name);
      const named = methods === undefined || 'kind' in methods ? [methods] : methods;
      for (const method of named) {
        if (method !== undefined) {
          found.add(method);
        }
      }
    }
  }
  return [...found];
}

/** The methods named `name` of what `receiver` is (see above). */
function methodsNamed(receiver: Expression, name: string, reading: ClassReading): readonly Node[] {
  const { classes, statics } = receiverClasses(receiver, reading);
  return methodsOf(classes, { name, statics }, reading.classesOf);
}

/** What a class runs as `callee` is called or constructed (see above). */
export function bodiesOfClasses(callee: Expression, reading: ClassReading): readonly Node[] {
  const { classesOf } = reading;
  const at = unwrapped(callee);
  if (at.kind === SyntaxKind.SuperKeyword) {
    const around = enclosingClass(at);
    return around === undefined
      ? []
      : constructorsOf(basesOf(around.declared, classesOf), classesOf);
  }
  const made = constructorsOf(classesOf(at), classesOf);
  return isPropertyAccessExpression(at)
    ? [...made, ...methodsNamed(at.expression, at.name.text, reading)]
    : made;
}

/**
 * The method a constructor of the language's calls of what it makes, by its class: of each element
 * of what it is handed first, a `Set`'s `add(element)`; of each entry, a `Map`'s `set(key, value)`.
 */
const DISPATCHED: ReadonlyMap<string, string> = new Map([
  ['Map', 'set'],
  ['Set', 'add'],
  ['WeakMap', 'set'],
  ['WeakSet', 'add'],
]);

/**
 * What the classes `named` of the code's, not `seen` yet, run of their bases' constructors as each
 * is made: of one that declares no constructor, what it extends; each now seen.
 */
function basesRun(
  named: readonly ClassLikeDeclaration[],
  seen: Set<ClassLikeDeclaration>,
): readonly Expression[] {
  const found: Expression[] = [];
  for (const each of named) {
    if (seen.has(each) || each.members.some((member) => isConstructorDeclaration(member))) {
      continue;
    }
    seen.add(each);
    const base = extendsOf(each);
    found.push(...(base === undefined ? [] : [base]));
  }
  return found;
}

/**
 * The classes of the language's whose constructors run as what `values` name makes: of a value that
 * names no class of the code's, its own; of a class that declares no constructor, its base's, in
 * turn (`basesRun`).
 */
function nativesRun(values: readonly Expression[], classesOf: ClassesOf): readonly string[] {
  const found: string[] = [];
  const seen = new Set<ClassLikeDeclaration>();
  let pending = values;
  while (pending.length > 0) {
    const next: Expression[] = [];
    for (const value of pending) {
      const named = classesOf(value);
      const global = named.length === 0 ? globalPathOf(unwrapped(value))?.join('.') : undefined;
      found.push(...(global === undefined ? [] : [global]));
      next.push(...basesRun(named, seen));
    }
    pending = next;
  }
  return found;
}

/**
 * What `call` makes, a construction or a constructor's `super(…)`, and what names the class whose
 * constructor runs: of `new Collect(items)`, `Collect`'s; of a `super(items)`, the class around it
 * and each that extends it, any of which it may make, and what it extends.
 */
function constructedBy(
  call: Node,
  { classesOf, subclassesOf }: ClassReading,
): { readonly made: readonly ClassLikeDeclaration[]; readonly run: Expression | undefined } {
  if (isNewExpression(call)) {
    return { made: classesOf(call.expression), run: call.expression };
  }
  const around =
    isCallExpression(call) && call.expression.kind === SyntaxKind.SuperKeyword
      ? enclosingClass(call.expression)
      : undefined;
  return around === undefined
    ? { made: [], run: undefined }
    : {
        made: [around.declared, ...subclassesOf(around.declared)],
        run: extendsOf(around.declared),
      };
}

/**
 * The methods of the code's a constructor of the language's calls of what `call` makes (see
 * `constructedBy`), handing each what `call` is handed first: `add` of `new Collect(items)`, whose
 * class extends `Set` (`DISPATCHED`).
 */
export function dispatchedOf(call: Node, reading: ClassReading): readonly Node[] {
  const { made, run } = constructedBy(call, reading);
  if (run === undefined || made.length === 0) {
    return [];
  }
  const natives = nativesRun([run], reading.classesOf);
  const names = new Set(natives.flatMap((each) => DISPATCHED.get(each) ?? []));
  return [...names].flatMap((name) => methodsOf(made, { name, statics: false }, reading.classesOf));
}
