import {
  type ArrayLiteralExpression,
  type BindingElement,
  type ExportAssignment,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isExportAssignment,
  isIdentifier,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralElementLike,
  type VariableDeclaration,
} from 'typescript/ast';

import {
  eitherOf,
  immutableLiteral,
  isFreezing,
  isLiteral,
  isPrimitive,
} from './closed-immutable.ts';
import { declarationsOf } from './closed-imported.ts';
import { isMember } from './closed-kept-carried.ts';
import { ANSWERS, CHANGING, ITERATING } from './closed-kept-lists.ts';
import { topDeclarationOf, topLevelOf } from './closed-kept-names.ts';
import { receiverOwns } from './closed-kept-owning.ts';
import { type LibraryCalls, libraryCalls } from './closed-makers.ts';
import {
  ANY,
  ANY_MODULE,
  besides,
  type Held,
  isItself,
  isRestOfColumns,
  isWrittenBuilt,
  isWrittenList,
  once,
  type Part,
  type PartsReading,
  pathOf,
  holdsPlace,
  placed,
  placeNamed,
  placesOf,
  placeRead,
  reaches,
  spreadInto,
  variableOf,
} from './closed-part-places.ts';
import { isAnswering, isSegmentExport } from './closed-segments.ts';
import { isClientsCall } from './closed-transactions.ts';
import {
  aliasedOf,
  type Changeable,
  constructed,
  declaresMethods,
  copiedInto,
  copiesPlace,
  isAssigning,
  isCaller,
  isChangeable,
  isContainer,
  isGlobalAlike,
  membersRead,
  oneOf,
  type Shown,
  shownByDeclaration,
  shownOf,
  type Telling,
} from './closed-whole.ts';
import {
  type Holder,
  holdersOf,
  type Imported,
  importOf,
  isDocumentFile,
  membersOf,
} from './closed-writes-holders.ts';
import { rootOf } from './kept-code.ts';
import { isScript } from './typescript.ts';
import { insideOf } from './uses.ts';

/**
 * What a value holds of the constants the code writes whole (`closed-whole.ts`), as the closed rule
 * of what a module keeps between calls follows them (`closed-part-uses.ts`): which parts of them,
 * each an object or a list some module writes and code may change, and where (`Held`). `PLANS` holds
 * the list itself, `PLANS[0]` the object written first in it, and `LABELS[status]`, of a table of
 * texts, nothing, so that it may go anywhere.
 *
 * It is told of the literals alone, through no call: through the names and the members a constant is
 * written of, and through the modules that export it again. Three parts no literal tells: a module's
 * whole, `import * as plans`, which holds what the module exports; a document, the object a bundler
 * parses one to; and what a segment exports for Next.js (`isSegmentExport`) that the code does not
 * write whole. Any member of these two may be a part of them; and so may any of a constant its own
 * module writes into as it loads (`isFilled`), which holds what is put there beside what its literal
 * shows. A literal declared immutable is a part too, which TypeScript lets no code change that it is
 * handed to, but what it holds by a name may be one it lets: what is handed on of a value is asked
 * so (`lent`).
 */

/** Nothing of a constant. */
const NOTHING: readonly Held[] = [];

/**
 * The most members a value is told of, read of a constant in turn through the constants it is
 * written of: no code reads so far, and each reading is asked once of each declaration.
 */
const DEEPEST = 32;

/** What the code holds of the constants it writes whole (see above), each read once. */
export class Parts {
  readonly #reading: PartsReading;

  readonly #told = new Map<Node, Shown | undefined>();

  /** What was told of each name's declaration, by the members asked of it. */
  readonly #taken = new Map<Node, Map<string, boolean>>();

  readonly #declared = new Map<Identifier, readonly Held[]>();

  /** What each part holds, in its places. */
  readonly #contents = new Map<Part, readonly Held[]>();

  /** Each literal declared immutable, and whether it fixes the literals written in it. */
  readonly #immutable = new Map<Part, boolean>();

  readonly #modules = new Map<string, readonly Held[]>();

  readonly #read = new WeakMap<readonly Held[], Map<string, readonly Held[]>>();

  /** What a library's calls answer and read (`closed-makers.ts`). */
  readonly calls: LibraryCalls;

  /** What the parts tell of what a value reads (`shownOf`): of a name, what its declaration shows. */
  readonly telling: Telling = {
    isFilled: (value) => this.#of(value).some(({ part }) => this.isFilled(part)),
    isMaker: (callee) => this.calls.isMaker(callee),
    shown: (name, members) => (this.#takes(name, members) ? this.#shownAt(name) : undefined),
  };

  constructor(reading: PartsReading) {
    this.#reading = reading;
    this.calls = libraryCalls(reading);
  }

  /**
   * Whether what `name`, read within a value written whole, or a member of it (`members`), holds is
   * told: by the declaration of a variable of this module, or of Drizzle's, which no code changes;
   * an import's is told, or is state, in the module that holds it. A function that says `this` is
   * not told, as it may write what it is called of; nor is what a prototype holds, but a method of
   * the language's that only reads, `Object.prototype.hasOwnProperty`.
   */
  #takes(name: Identifier, members: readonly (string | undefined)[]): boolean {
    const declared = topDeclarationOf(name);
    const [method = ''] = members;
    // A method of the language's that answers nothing of what it is called on, nor hands it on.
    const isRead =
      ANSWERS.get(method) === 'none' && !CHANGING.has(method) && !ITERATING.has(method);
    if (members.includes('prototype') && (declared !== undefined || !isRead)) {
      return false;
    }
    if (declared === undefined) {
      return isGlobalAlike(name) && !members.includes(undefined);
    }
    if (members.length > DEEPEST) {
      return false;
    }
    const taken = this.#taken.get(declared) ?? new Map<string, boolean>();
    this.#taken.set(declared, taken);
    const asked = JSON.stringify(members);
    let takes = taken.get(asked);
    if (takes === undefined) {
      taken.set(asked, false);
      takes = this.#takesDeclared(name, declared, members);
      taken.set(asked, takes);
    }
    return takes;
  }

  /** The same (`#takes`), of a name the module's top level declares, `declared`. */
  #takesDeclared(
    name: Identifier,
    declared: Identifier,
    members: readonly (string | undefined)[],
  ): boolean {
    const variable = variableOf(declared);
    const isTold = variable === undefined || this.tells(variable) || this.#isDrizzleName(declared);
    // Of a module's whole, the member read is its export of that name.
    const member = importOf(declared)?.name === '*' ? members.at(-1) : undefined;
    const declarations = isTold ? declarationsOf(name, this.#reading, member) : undefined;
    const rest = member === undefined ? members : members.slice(0, -1);
    const ofMember = rest.length > 0;
    return (
      declarations?.every(
        (each) => !isCaller(each, ofMember) && (!ofMember || this.#takesThrough(each, rest)),
      ) ?? false
    );
  }

  /** Whether `members` are told of what `declared` declares: of a constant of another value, as of that. */
  #takesThrough(declared: Node, members: readonly (string | undefined)[]): boolean {
    const variable = isIdentifier(declared) ? variableOf(declared) : undefined;
    const value = variable?.initializer;
    // Of a name a pattern takes, the keys it is taken by, read of what is taken apart; and its default.
    const { parent } = declared;
    const fallback = isBindingElement(parent) ? parent.initializer : undefined;
    return (
      (value === undefined || this.#takesOf(value, [...members, ...pathOf(declared)])) &&
      (fallback === undefined || this.#takesOf(fallback, members))
    );
  }

  /**
   * Whether `members`, read of `value` in turn, the last first, are told: of a primitive, as the
   * language's; of a name, or a member of one, as of that name; of either of two values, of a value
   * frozen, or of what `Object.assign` answers, as of each; of a literal, as of what it holds at the
   * member read first. Of any other, they are what a library answers.
   */
  #takesOf(value: Expression, members: readonly (string | undefined)[]): boolean {
    const inner = insideOf(value);
    const name = rootOf(inner);
    if (name !== undefined && !isPrimitive(inner)) {
      return this.#takes(name, [...members, ...membersRead(inner)]);
    }
    const same = isFreezing(inner) || isAssigning(inner) ? inner.arguments : eitherOf(inner);
    if (same !== undefined) {
      return same.every((each) => this.#takesOf(each, members));
    }
    const read = members.at(-1) ?? ANY.member;
    const rest = members.slice(0, -1);
    // What a spread gives it may be at any place of its own, read of it as of the literal.
    return placesOf(inner).every(({ place, value: held }) => {
      const isRead = place === undefined || reaches(place, read);
      return !isRead || this.#takesOf(held, place === undefined ? members : rest);
    });
  }

  /**
   * What the value of `name`, which is told, is shown to be, a member of it as it is too: of a
   * constant's, or of what a module exports by default, what it is given.
   */
  #shownAt(name: Identifier): Shown {
    const declared = declarationsOf(name, this.#reading) ?? [];
    const values = declared.map((each) =>
      isIdentifier(each) || isExportAssignment(each) ? this.#shown(each) : undefined,
    );
    const shown = declared.length === 0 ? undefined : oneOf(values);
    return shown ?? 'whole';
  }

  /** What `declared`, a constant's name or what a module exports by default, shows its value to be. */
  #shown(declared: Identifier | ExportAssignment): Shown | undefined {
    const declaration = isIdentifier(declared) ? variableOf(declared) : declared;
    return declaration === undefined
      ? undefined
      : shownByDeclaration(declaration, this.telling, this.#told);
  }

  #isDrizzleName(declared: Identifier): boolean {
    const sourceFile = declared.getSourceFile();
    return (
      this.#reading.built(sourceFile.fileName, declared.text) ||
      this.#reading.handlesOf(sourceFile).has(declared.text)
    );
  }

  /** What `node`, a value written whole or one of it, holds: `fixed`, within a literal `as const`. */
  #of(node: Expression, fixed = false): readonly Held[] {
    const declared = immutableLiteral(node, fixed);
    if (declared !== undefined) {
      this.#immutable.set(declared.literal, declared.deep);
      return [{ at: [], part: declared.literal }];
    }
    const value = insideOf(node);
    const isList = isCallExpression(value) && shownOf(value, this.telling) === 'list';
    if (isList || isChangeable(value)) {
      return [{ at: [], part: value }];
    }
    if (isIdentifier(value)) {
      const name = topDeclarationOf(value);
      return name === undefined ? NOTHING : this.ofDeclared(name);
    }
    if (isMember(value)) {
      return this.read(this.#of(value.expression), placeRead(value));
    }
    if (isAssigning(value)) {
      // Of an object written first, that object, which holds what is copied into it (`#written`);
      // else the value given first, and what the others hold by their members, copied into it: of a
      // literal written there, which nothing else holds, the literal itself, as a literal is held.
      const [first] = value.arguments;
      if (first !== undefined && isObjectLiteralExpression(insideOf(first))) {
        return this.#of(first);
      }
      return value.arguments.flatMap((each, at) => {
        const held = this.#of(each);
        return at === 0 || isLiteral(insideOf(each)) ? held : this.opened(held);
      });
    }
    const answered = isFreezing(value) ? value.arguments : (eitherOf(value) ?? []);
    return once(answered.flatMap((each) => this.#of(each)));
  }

  /** What the name `declared` is given, or imports. */
  #named(declared: Identifier): readonly Held[] {
    // Of a function Next.js calls, read by the code too, what it answers, however it is declared.
    const answered = isAnswering(declared) ? this.#reading.answered(declared) : [];
    const held = answered.map((part): Held => ({ at: [], part }));
    const { parent } = declared;
    if (isVariableDeclaration(parent)) {
      return [...this.#given(parent), ...held];
    }
    if (isBindingElement(parent)) {
      return this.#bound(parent);
    }
    const imported = importOf(declared);
    return imported === undefined
      ? held
      : this.#ofImport(imported, declared.getSourceFile().fileName);
  }

  /** What the variable `declaration`, of a module's top level, is given. */
  #given(declaration: VariableDeclaration): readonly Held[] {
    const { initializer, name } = declaration;
    if (initializer !== undefined && this.tells(declaration)) {
      return this.#of(initializer);
    }
    return isIdentifier(name) && isSegmentExport(name.getSourceFile().fileName, name.text)
      ? [{ at: [], part: name }]
      : NOTHING;
  }

  /**
   * What `element`, of a pattern a constant of a module's top level is taken apart by, binds: of
   * the rest of a record of columns, an object of its own, itself (`isRestOfColumns`).
   */
  #bound(element: BindingElement): readonly Held[] {
    const { initializer, parent: pattern } = element;
    const { parent } = pattern;
    let held = NOTHING;
    if (isBindingElement(parent)) {
      held = this.#bound(parent);
    } else if (isVariableDeclaration(parent)) {
      held = this.#given(parent);
    }
    const otherwise = initializer === undefined ? NOTHING : this.#of(initializer);
    return isRestOfColumns(element)
      ? [{ at: [], part: element.name }]
      : [...this.taken(element, held), ...otherwise];
  }

  #held(part: Part): readonly Held[] {
    let held = this.#contents.get(part);
    if (held === undefined) {
      this.#contents.set(part, NOTHING);
      held = this.#heldIn(part);
      this.#contents.set(part, held);
    }
    return held;
  }

  #heldIn(part: Part): readonly Held[] {
    if (typeof part === 'string' || isIdentifier(part) || isWrittenBuilt(part)) {
      return [{ at: [ANY.member], part }];
    }
    if (isSourceFile(part)) {
      return this.#exported(part.fileName);
    }
    const written = this.#written(part);
    return this.isFilled(part)
      ? [
          { at: [ANY.member], part },
          ...written.map((each) => ({ ...each, at: [ANY.member, ...each.at.slice(1)] })),
        ]
      : written;
  }

  /** What the literal `part` shows it holds: of a `Map`, pairs of a key and a value. */
  #written(part: Changeable): readonly Held[] {
    const fixed = this.#immutable.get(part) ?? false;
    if (isArrayLiteralExpression(part)) {
      return this.#listed(part, fixed);
    }
    if (isObjectLiteralExpression(part)) {
      const own = part.properties.flatMap((member) => this.#member(member, fixed));
      // An object `Object.assign` writes first holds what each other it is given holds by a member.
      const sources = copiedInto(part);
      return [...own, ...sources.flatMap((each) => this.opened(this.#of(each)))];
    }
    if (!isContainer(part)) {
      // What a URL's `searchParams` is written into, the URL is.
      return constructed(part) === 'URL' ? [{ at: ['searchParams'], part }] : NOTHING;
    }
    const given = part.arguments ?? [];
    const each = given.flatMap((from) => this.read(this.#of(from), ANY.index));
    return placed(ANY.index, constructed(part) === 'Map' ? this.opened(each) : each);
  }

  /** What a list written holds, each element at its index, where nothing is spread before it. */
  #listed({ elements }: ArrayLiteralExpression, fixed: boolean): readonly Held[] {
    const spread = elements.findIndex((each) => isSpreadElement(each));
    return elements.flatMap((each, index) => {
      if (isSpreadElement(each)) {
        return placed(ANY.index, this.read(this.#of(each.expression, fixed), ANY.index));
      }
      const place = spread === -1 || index < spread ? String(index) : ANY.index;
      return placed(place, this.#of(each, fixed));
    });
  }

  #member(member: ObjectLiteralElementLike, fixed: boolean): readonly Held[] {
    if (isSpreadAssignment(member)) {
      // TypeScript reads a literal spread into an object `as const` as one of its own.
      return spreadInto(member, this.opened(this.#of(member.expression)));
    }
    if (isPropertyAssignment(member)) {
      return placed(placeNamed(member.name), this.#of(member.initializer, fixed));
    }
    return isShorthandPropertyAssignment(member) && isIdentifier(member.name)
      ? placed(member.name.text, this.#of(member.name))
      : NOTHING;
  }

  /** What the module `from` exports, each by its name (`membersOf`). */
  #exported(from: string): readonly Held[] {
    const { documents, named } = membersOf(from, this.#reading);
    const ofDocuments = documents.flatMap((file) => this.#ofHolder({ holder: file, name: '*' }));
    const ofNamed = [...named].flatMap(([name, holders]) => {
      return placed(
        name,
        holders.flatMap((each) => this.#ofHolder(each)),
      );
    });
    return [...ofNamed, ...this.opened(ofDocuments)];
  }

  /** What `imported` takes: of a module's whole, the module, as a namespace holds what it shows. */
  #ofImport(imported: Imported, from: string): readonly Held[] {
    const holders = holdersOf({ ...imported, namespace: true }, from, this.#reading);
    return holders.flatMap((each) => this.#ofHolder(each));
  }

  /** What a module holds by a name of its own: of `*`, its whole. */
  #ofHolder({ holder, local, name }: Holder): readonly Held[] {
    if (!isScript(holder)) {
      return isDocumentFile(holder) ? [{ at: [], part: holder }] : NOTHING;
    }
    if (name === '*') {
      return this.#ofModule(holder);
    }
    const sourceFile = this.#reading.parse(holder);
    const declared = local === undefined ? undefined : topLevelOf(sourceFile).get(local);
    if (declared !== undefined) {
      return this.ofDeclared(declared);
    }
    const given = sourceFile.statements.find((each) => isExportAssignment(each));
    return given !== undefined && this.tells(given) ? this.#of(given.expression) : NOTHING;
  }

  /** The whole of the module `file`: nothing, where no value it exports is a part of a constant. */
  #ofModule(file: string): readonly Held[] {
    let held = this.#modules.get(file);
    if (held === undefined) {
      const part = this.#reading.parse(file);
      held = [{ at: [], part }];
      this.#modules.set(file, held);
      held = this.#held(part).length === 0 ? NOTHING : held;
      this.#modules.set(file, held);
    }
    return held;
  }

  /**
   * Whether `receiver` reads a member of a list its module writes into as it loads, `HOLDER[0]` of
   * `HOLDER.push({ … })` or `HOLDER[0] = { … }`, which may hold anything: what the literal shows of
   * it is not all it holds.
   */
  #isFilledElement(receiver: Expression): boolean {
    const value = insideOf(aliasedOf(receiver));
    return (
      isMember(value) &&
      this.#of(value.expression).some(({ at, part }) => {
        const isList = typeof part !== 'string' && isArrayLiteralExpression(part);
        return at.length === 0 && isList && this.isFilled(part);
      })
    );
  }

  /**
   * Whether `declaration`, of a variable or of what a module exports by default, tells all its value
   * holds: a constant of a module's top level, written whole.
   */
  tells(declaration: ExportAssignment | VariableDeclaration): boolean {
    return shownByDeclaration(declaration, this.telling, this.#told) !== undefined;
  }

  /**
   * Whether `value`, of code that runs as the module loads, is written whole and holds no part of a
   * constant, nor of itself, that code may change (`lent`) — a primitive, a function, an element,
   * what a library of the list makes, a literal declared immutable of those — or, of one `copied`,
   * holds none by a member.
   */
  holdsNone(value: Expression, copied: boolean): boolean {
    const held = this.#of(value);
    return (
      this.lent(copied ? this.opened(held) : held).length === 0 &&
      shownOf(value, this.telling) !== undefined
    );
  }

  /** Whether the application's own code declares `name`, of a module's top level: none of a package's. */
  isDeclared(name: Identifier): boolean {
    const declarations = declarationsOf(name, this.#reading);
    return topDeclarationOf(name) !== undefined && declarations?.length !== 0;
  }

  /**
   * Whether `receiver`, which the code calls the method `name` of, may hold a function of that name of
   * its own, as the code shows it: an object it holds that has a member of the name, or one it does
   * not name, or that a module writes into as it loads, or that `Object.assign` copies one into
   * (`copiesPlace`); an element of a list a module writes into as it loads (`#isFilledElement`); or
   * a module's whole.
   */
  ownsMethod(receiver: Expression, name: string): boolean {
    const owns = this.#of(aliasedOf(receiver)).some(({ at, part }) => {
      const isObject = typeof part !== 'string' && isObjectLiteralExpression(part);
      const shown =
        isObject && (this.isFilled(part) || holdsPlace(part, name) || copiesPlace(part, name));
      return at.length === 0 && (shown || (typeof part !== 'string' && isSourceFile(part)));
    });
    return owns || declaresMethods(receiver, this.#reading) || this.#isFilledElement(receiver);
  }

  /**
   * Whether `receiver`, of a method the code hands what a module holds, may hold a method of the name
   * of its own (`ownsMethod`), or as it is made (`receiverOwns`): `getApi().includes(…)`.
   */
  ownsHandedMethod(receiver: Expression, name: string): boolean {
    const owns = (each: Expression, method: string): boolean => this.ownsMethod(each, method);
    return receiverOwns(receiver, name, { owns, reading: this.#reading });
  }

  /** Whether the module of `part` writes into it as it loads. */
  isFilled(part: Part): boolean {
    return this.#reading.isFilled(part);
  }

  /** The same, of a module that writes into `moved`, parts of others, as it loads. */
  movedIn(moved: ReadonlySet<Part>): Parts {
    const isFilled = (part: Part): boolean => moved.has(part) || this.isFilled(part);
    return new Parts({ ...this.#reading, isFilled });
  }

  /**
   * Whether `name`, of its module's top level or an import of it, is what a builder of Drizzle's
   * made, or the member `member` read off it, `name` being the whole of a module.
   */
  isBuilt(name: Identifier, member?: string): boolean {
    return this.#reading.built(name.getSourceFile().fileName, name.text, member);
  }

  /**
   * Whether `node`, a call or a tag, is Drizzle's, which writes nothing it is handed: through a
   * transaction's client too (`isClientsCall`).
   */
  isDrizzle(node: Node): boolean {
    return isClientsCall(node, this.#reading.clientsOf);
  }

  /** What `declared`, a name of a module's top level, holds: nothing, where its declaration tells none. */
  ofDeclared(declared: Identifier): readonly Held[] {
    let held = this.#declared.get(declared);
    if (held === undefined) {
      this.#declared.set(declared, NOTHING);
      held = this.#named(declared);
      this.#declared.set(declared, held);
    }
    return held;
  }

  /**
   * What the whole of the module, or the document, that `specifier` names from `from` holds; of no
   * name the code shows, that of any.
   */
  ofLoaded(specifier: string | undefined, from: string): readonly Held[] {
    if (specifier === undefined) {
      return [{ at: [], part: ANY_MODULE }];
    }
    const file = this.#reading.targetOf(specifier, from);
    return file === undefined ? NOTHING : this.#ofHolder({ holder: file, name: '*' });
  }

  /** What is read at `place` of a value that holds `held`: of `ANY.index`, each of its elements. */
  read(held: readonly Held[], place: string): readonly Held[] {
    let reads = this.#read.get(held);
    if (reads === undefined) {
      reads = new Map();
      this.#read.set(held, reads);
    }
    let found = reads.get(place);
    if (found === undefined) {
      found = once(
        this.opened(held).flatMap(({ at, part }) =>
          reaches(at[0] ?? ANY.member, place) ? [{ at: at.slice(1), part }] : NOTHING,
        ),
      );
      reads.set(place, found);
    }
    return found;
  }

  /** What a copy of a value that holds `held` holds: what each part itself holds, in its place. */
  opened(held: readonly Held[]): readonly Held[] {
    return once(held.flatMap((each) => (isItself(each) ? this.#held(each.part) : [each])));
  }

  /**
   * What a list holds that is made of the elements of what holds `held` where that is a list, and of
   * that itself where it is none: of `flat` and `flatMap`, and of what `concat` is handed.
   */
  flattened(held: readonly Held[]): readonly Held[] {
    const whole = held.filter((each) => !isWrittenList(each));
    return placed(ANY.index, [...whole, ...this.read(held, ANY.index)]);
  }

  /** What `element`, of a pattern that takes a value apart that holds `held`, takes of it. */
  taken(element: BindingElement, held: readonly Held[]): readonly Held[] {
    const { dotDotDotToken: rest, name, parent: pattern, propertyName } = element;
    if (isArrayBindingPattern(pattern)) {
      return rest === undefined
        ? this.read(held, String(pattern.elements.indexOf(element)))
        : placed(ANY.index, this.read(held, ANY.index));
    }
    if (rest === undefined) {
      return this.read(held, placeNamed(propertyName ?? name));
    }
    const elements = isObjectBindingPattern(pattern) ? pattern.elements : [];
    return besides(
      this.opened(held),
      elements.map((each) => (each === element ? undefined : (each.propertyName ?? each.name))),
    );
  }

  /**
   * The parts that code may change which is handed a value that holds `held`: each it holds, and
   * each these hold in turn, of whatever constant, but a literal declared immutable, and a module's
   * whole, no name of which its importers give another value.
   */
  lent(held: readonly Held[]): readonly Part[] {
    return this.within(held.map(({ part }) => part)).filter(
      (part) => typeof part === 'string' || (!isSourceFile(part) && !this.#immutable.has(part)),
    );
  }

  /** Each of `from`, and each part these hold in turn, of whatever constant. */
  within(from: readonly Part[]): readonly Part[] {
    const parts = new Set<Part>();
    const next = [...from];
    for (let part = next.shift(); part !== undefined; part = next.shift()) {
      if (!parts.has(part)) {
        parts.add(part);
        for (const held of this.#held(part)) {
          next.push(held.part);
        }
      }
    }
    return [...parts];
  }
}
