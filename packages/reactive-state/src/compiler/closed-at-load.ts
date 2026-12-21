import {
  type AwaitExpression,
  type BinaryExpression,
  type Decorator,
  type Expression,
  type Identifier,
  isAssignmentOperator,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isDecorator,
  isExportDeclaration,
  isForOfStatement,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isSourceFile,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { isFunctionLike } from './called-functions.ts';
import {
  type Called,
  calleeOf,
  type Found,
  handedAs,
  handedTo,
  isCalled,
  loadsNamed,
  quoted,
  rootOf,
  runAs,
} from './closed-at-load-calls.ts';
import {
  type OwnFunction,
  givenTo,
  heldIn,
  importedBy,
  isGenerator,
  isOwnFunction,
  type LoadReading,
  ValuesAtLoad,
} from './closed-at-load-values.ts';
import { isMember, memberName } from './closed-kept-carried.ts';
import { ITERATING } from './closed-kept-lists.ts';
import { declarationOf } from './closed-kept-names.ts';
import { answersOf } from './kept-code.ts';
import { isFramework } from './module-specifiers.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { isAmbient } from './type-syntax.ts';
import { insideOf } from './uses.ts';

/**
 * What a module runs as it loads that can read the database or make a query builder, as a closed
 * rule: beside Drizzle's builders, what either makes is kept between requests, one's condition
 * refined into another's, or rows read once. One walk of the code that runs then — none of the
 * types, the imports and the exports of names, nor of a function's body — reads each call, `new`,
 * tag, decorator, `await`, `for await` and assignment by what its callee is reached from, and by how
 * that name is declared (`closed-at-load-values.ts`).
 *
 * What can do neither passes: the language's; a package's; an apart module's, which reaches neither
 * the database's module nor a builder (`closed-at-load-reach.ts`); and a builder's, which makes a
 * table, a column or a part of a query, but a `new` of one, and a call handed the database by a name.
 * Everything else counts: a module's of the application's that is not apart, a class and a `let` of
 * the module's own, and any form the rule does not know. So that what a call that passes answers may
 * be called in turn, none is handed what counts, nor is that written where other code may read it.
 *
 * Two calls are read on: one of a function of the module's own, whose body runs then, and one handed
 * a function written there, which may run it. Each body is read as the module's own code is, and what
 * the second answers. A package's call may keep a function it is handed, `cache(async () => …)`: that
 * is not read, but a call of what it answered counts where the function does.
 *
 * Nothing at run time checks the answer, so what the rule does not follow it counts. What it does not
 * see at all the package README says ("What a module runs as it loads").
 */

/** What is left to read: a node, or what is asked once those before it are read. */
type Step = Node | (() => Found | undefined);

/** One reading of code that runs. */
interface Pass {
  /** What is left of it, the next last. */
  readonly steps: Step[];
  /** The module's own functions read in it. */
  readonly followed: Set<OwnFunction>;
}

/** A module that is not apart, by the name of it a value is reached from or holds. */
interface Named {
  readonly name: string;
  /** How a reason says it. */
  readonly module: string;
  readonly builds: boolean;
}

/** The methods of text that call the function they are handed. */
const REPLACING: ReadonlySet<string> = new Set(['replace', 'replaceAll']);

function childrenOf(node: Node): readonly Node[] {
  const children: Node[] = [];
  node.forEachChild((child) => {
    children.push(child);
  });
  return children;
}

/** Puts `nodes` on `steps`, to be read next, in their order. */
function put(steps: Step[], nodes: readonly Node[]): void {
  for (const node of nodes.toReversed()) {
    steps.push(node);
  }
}

/** What runs where `fn`, a function whose body does not, stands: its decorators and computed name. */
function edgesOf(fn: Node): readonly Node[] {
  return childrenOf(fn).flatMap((child) => {
    const edges = isParameterDeclaration(child) ? (child.modifiers ?? []) : [child];
    return edges.filter((each) => isDecorator(each) || isComputedPropertyName(each));
  });
}

/** The reading of one module. */
class AtLoad {
  readonly #reading: LoadReading;
  readonly #values: ValuesAtLoad;
  /** The functions written in place that a call that passes is handed, which may run then. */
  readonly #running = new Set<Node>();

  constructor(sourceFile: SourceFile, reading: LoadReading) {
    this.#reading = reading;
    this.#values = new ValuesAtLoad(
      sourceFile,
      reading,
      (fn) => this.firstOf(childrenOf(fn)) !== undefined,
    );
  }

  /** What `node` runs itself that counts; what is left to read of it goes on `pass`. */
  #ran(node: Node, pass: Pass): Found | undefined {
    if (
      isAmbient(node) ||
      isTypeOnly(node) ||
      isImportDeclaration(node) ||
      isImportEqualsDeclaration(node) ||
      isExportDeclaration(node)
    ) {
      return undefined;
    }
    if (isFunctionLike(node) && !this.#running.has(node)) {
      put(pass.steps, edgesOf(node));
      return undefined;
    }
    const found = this.#counted(node);
    if (found !== undefined) {
      return found;
    }
    // A function of its own runs first, then what the node holds, then what is asked after it.
    if (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      pass.steps.push(() => this.#writes(node));
    } else if (isCalled(node)) {
      pass.steps.push(() => this.#answers(node));
    }
    put(pass.steps, childrenOf(node));
    const own = isCalled(node) ? this.#values.ownCalled(node) : undefined;
    if (own !== undefined && !pass.followed.has(own)) {
      pass.followed.add(own);
      put(pass.steps, childrenOf(own));
    }
    return undefined;
  }

  /** What `node` runs itself that counts, of each form the rule reads. */
  #counted(node: Node): Found | undefined {
    if (isCalled(node)) {
      return this.#calls(node);
    }
    if (isDecorator(node)) {
      return this.#decorates(node);
    }
    if (isAwaitExpression(node)) {
      return this.#awaits(node);
    }
    return isForOfStatement(node) && node.awaitModifier !== undefined
      ? { remedy: 'reads', said: 'runs `for await (…)`' }
      : undefined;
  }

  /**
   * What a call, a `new` or a tag runs, or hands on, that counts: of a function of the module's own,
   * what it is handed alone, as its body is read for itself (`#ran`).
   */
  #calls(call: Called): Found | undefined {
    if (loadsNamed(call)) {
      return undefined;
    }
    if (this.#values.ownCalled(call) !== undefined) {
      return this.#handsOn(call);
    }
    const callee = calleeOf(call);
    const whose = this.#values.whoseIs(callee);
    // A driver's function and `cache` are no plain values: they pass where they are called by name.
    const isByName = whose === 'cache' || whose === 'driver' || this.#values.isPlain(callee);
    if (!(whose === 'builder' ? this.#values.isMaking(call) : isByName)) {
      return this.#runs(call);
    }
    if (whose === undefined) {
      return this.#handsOn(call);
    }
    if (whose !== 'builder') {
      return undefined;
    }
    // What a builder made may be a list, or text, whose method runs what it is handed.
    const method = memberName(callee) ?? '';
    if (ITERATING.has(method) || REPLACING.has(method)) {
      return this.#handsOn(call);
    }
    const database = handedTo(call).find((each) => this.#readsDatabase(each));
    return database === undefined ? undefined : this.#hands(database, call);
  }

  /**
   * The first that counts of what `call` hands to code that may run it or keep it. A function written
   * there, but a generator, is read as run, and what it answers after (`#answers`).
   */
  #handsOn(call: Called): Found | undefined {
    for (const each of handedTo(call)) {
      const value = insideOf(each);
      if (isOwnFunction(value) && !isGenerator(value)) {
        this.#running.add(value);
      } else if (!this.#values.isPlain(value)) {
        return this.#hands(value, call);
      }
    }
    return undefined;
  }

  /** What a function written there that `call` may run (`#handsOn`) answers that counts. */
  #answers(call: Called): Found | undefined {
    for (const each of handedTo(call)) {
      const fn = insideOf(each);
      const answer = this.#running.has(fn)
        ? answersOf(fn).find((one) => !this.#values.isPlain(one))
        : undefined;
      if (answer !== undefined) {
        const said = `hands a function that answers \`${quoted(answer)}\` to ${handedAs(call)}`;
        return { remedy: 'reads', said };
      }
    }
    return undefined;
  }

  /** Any decorator but a builder's or a package's: it is handed the class, or what it decorates. */
  #decorates({ expression }: Decorator): Found | undefined {
    const passes =
      this.#values.whoseIs(expression) !== undefined && this.#values.isPlain(expression);
    return passes ? undefined : this.#said(`runs \`@${quoted(expression)}\``, expression);
  }

  /** Any `await` but of a call of the framework's, by the name it is imported by. */
  #awaits({ expression }: AwaitExpression): Found | undefined {
    const value = insideOf(expression);
    const called = isCallExpression(value) ? calleeOf(value) : undefined;
    const imported = called !== undefined && isIdentifier(called) ? importedBy(called) : undefined;
    if (imported !== undefined && isFramework(imported.specifier)) {
      return undefined;
    }
    const said = isCallExpression(value) ? runAs(value) : `\`${quoted(value)}\``;
    return { remedy: 'reads', said: `runs \`await ${said.slice(1)}` };
  }

  /**
   * What `node`, an assignment, writes that counts where other code may read it: into any place but
   * a name of the module's, which counts where it is read, and a member of a function or a class of
   * the module's, `Card.Title = Title`, or of such a class's prototype.
   */
  #writes(node: BinaryExpression): Found | undefined {
    if (this.#values.isPlain(node.right) || this.#isOwnTarget(insideOf(node.left))) {
      return undefined;
    }
    const said = `writes \`${quoted(node.right)}\` into \`${quoted(node.left)}\``;
    return { remedy: 'reads', said };
  }

  /** Whether `target` is one of those: a name, or a member of what is declared a function or a class. */
  #isOwnTarget(target: Expression): boolean {
    const within = isMember(target) ? insideOf(target.expression) : target;
    const inherited = isMember(within) && memberName(within) === 'prototype';
    const of = inherited ? insideOf(within.expression) : within;
    const declared =
      isIdentifier(of) && importedBy(of) === undefined ? declarationOf(of)?.declared : undefined;
    if (declared === undefined) {
      return false;
    }
    const given = givenTo(declared);
    const held = given === undefined ? declared.parent : insideOf(given);
    const isClass = isClassDeclaration(held) || isClassExpression(held);
    return of === target || isClass || (!inherited && isOwnFunction(held));
  }

  /** Whether `value` reads, outside its functions, a name the module holds the database by. */
  #readsDatabase(value: Node): boolean {
    if (isTypeOnly(value) || isFunctionLike(value)) {
      return false;
    }
    if (!isIdentifier(value) || !readsBinding(value)) {
      return childrenOf(value).some((each) => this.#readsDatabase(each));
    }
    const scope = declarationOf(value)?.scope;
    if (scope === undefined || !isSourceFile(scope)) {
      return false;
    }
    const imported = importedBy(value);
    const reaches = imported === undefined ? imported : this.#reading.reaches(imported.specifier);
    const mayHold = reaches === 'database' || reaches === 'itself';
    return this.#reading.handles.has(value.text) || (mayHold && !this.#reading.built(value.text));
  }

  /** `call`, which counts, as a reason says it. */
  #runs(call: Called): Found {
    const callee = calleeOf(call);
    const found = this.#said(`runs ${runAs(call)}`, callee);
    const declared = isIdentifier(callee) ? declarationOf(callee)?.declared : undefined;
    if (declared !== undefined && isNewExpression(call) && isClassDeclaration(declared.parent)) {
      return { ...found, remedy: 'module' };
    }
    return this.#namedIn(callee)?.builds === true && this.#isWithinTable(call)
      ? { ...found, remedy: 'columns' }
      : found;
  }

  /** `value`, which counts, handed to `call`, as a reason says it. */
  #hands(value: Expression, call: Called): Found {
    const named = this.#namedIn(value);
    const held = isIdentifier(rootOf(value)) ? 'of' : `which holds \`${named?.name ?? ''}\` of`;
    const of = named === undefined ? '' : `, ${held} ${named.module},`;
    return {
      remedy: named === undefined ? 'reads' : 'module',
      said: `hands \`${quoted(value)}\`${of} to ${handedAs(call)}`,
    };
  }

  /** `said`, of `value`, which counts, with the module that is not apart it is of, where it is. */
  #said(said: string, value: Expression): Found {
    const named = this.#namedIn(value);
    const held = isIdentifier(rootOf(value)) ? 'of' : `of what holds \`${named?.name ?? ''}\` of`;
    return named === undefined
      ? { remedy: 'reads', said }
      : { remedy: 'module', said: `${said}, ${held} ${named.module}` };
  }

  /** The module that is not apart, nor the database's own, that `name` is imported of. */
  #named(name: Identifier): Named | undefined {
    const specifier = importedBy(name)?.specifier;
    const reaches = specifier === undefined ? undefined : this.#reading.reaches(specifier);
    if (reaches !== 'builder' && reaches !== 'database') {
      return undefined;
    }
    const builds = reaches === 'builder';
    const module = `\`${specifier}\`, a module that reaches ${builds ? 'a builder' : 'the database'}`;
    return { builds, module, name: name.text };
  }

  /** The module that is not apart `value` is reached from, or a list or an object it is holds of. */
  #namedIn(value: Expression): Named | undefined {
    const root = rootOf(value);
    if (isIdentifier(root)) {
      return this.#named(root);
    }
    const held = heldIn(root)?.filter((each) => each !== undefined) ?? [];
    for (const each of held) {
      const named = this.#namedIn(each);
      if (named !== undefined) {
        return named;
      }
    }
    return undefined;
  }

  /** Whether `node` stands in an object a builder's call is handed, outside a function: a table's columns. */
  #isWithinTable(node: Node): boolean {
    let within = false;
    for (let at = node.parent; !isSourceFile(at) && !isFunctionLike(at); at = at.parent) {
      within ||= isObjectLiteralExpression(at);
      if (within && isCallExpression(at) && this.#values.whoseIs(at.expression) === 'builder') {
        return true;
      }
    }
    return false;
  }

  /** The first of what `nodes` run that counts, in their order: on a list, however deep calls go. */
  firstOf(nodes: readonly Node[]): Found | undefined {
    const pass: Pass = { followed: new Set(), steps: nodes.toReversed() };
    for (let step = pass.steps.pop(); step !== undefined; step = pass.steps.pop()) {
      const found = typeof step === 'function' ? step() : this.#ran(step, pass);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
}

/**
 * The first of what `sourceFile` runs as it loads that can read the database or make a query builder
 * (above), as `reading` tells of the modules it imports.
 */
export function foundAtLoad(sourceFile: SourceFile, reading: LoadReading): Found | undefined {
  return new AtLoad(sourceFile, reading).firstOf(childrenOf(sourceFile));
}
