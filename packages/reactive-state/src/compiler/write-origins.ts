import {
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  type ImportEqualsDeclaration,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isTaggedTemplateExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isFunctionDeclaration,
  isIdentifier,
  isImportEqualsDeclaration,
  isModuleDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isVariableStatement,
  type ModuleBlock,
  type ModuleDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { thenableThisSources } from './event-thenable-this.ts';
import { frameMemberName } from './framed-bindings.ts';
import { convertedOrigin, nativeObjectInput } from './native-object-inputs.ts';
import { bindingIdentifiers } from './scope.ts';
import { heldByArrayConstruction } from './write-array-construction-origins.ts';
import { arrayOrigins } from './write-array-origins.ts';
import { heldByAssignedMember, heldByAssignedResult } from './write-assign-results.ts';
import { membersOff, namespaceOf } from './write-await-selections.ts';
import { awaitedHolderInputs } from './write-awaited-inputs.ts';
import { heldByBackingView } from './write-backing-views.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  awaitedContext,
  containedContext,
  elementContext,
  followedWithin,
  heldByCall,
  originQuery,
  ownReturnImports,
  returnedContext,
  shiftedContext,
  type UnreadKeys,
  unreadContext,
} from './write-call-returns.ts';
import { heldByCollectionInput } from './write-collection-inputs.ts';
import { heldByCreatedObject } from './write-created-getter-origins.ts';
import {
  declaredAt,
  declaringOf,
  importsIn,
  type Keys,
  type Variable,
} from './write-declarations.ts';
import { heldByErrorCause } from './write-error-cause-origins.ts';
import { heldByBases, heldByStatics } from './write-held-statics.ts';
import { importAliasOf } from './write-import-aliases.ts';
import { type HeldImport, rootedIn, selected } from './write-import-origins.ts';
import { iteratorResultOrigins } from './write-iterator-helper-origins.ts';
import { heldByKeptLoop, heldByKeptPasses } from './write-kept-iteration-origins.ts';
import {
  heldByLentToArray,
  heldByLentToUnknown,
  heldByLentToValue,
  heldByLiteralMembers,
} from './write-literal-members.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';
import { heldByNativeResult } from './write-native-results.ts';
import { importedObjectOrigins } from './write-object-input-origins.ts';
import { declaredValues } from './write-origin-values.ts';
import { unknownProxyMember } from './write-proxy-get-origins.ts';
import { heldByProxyCall } from './write-proxy-targets.ts';
import { heldByRetainedNative } from './write-retained-native-origins.ts';
import { staticOwner } from './write-statics.ts';

export { loadsModules } from './write-module-loads.ts';
export type { HeldImport } from './write-import-origins.ts';

/**
 * What a name a module's code writes through holds of another module's, where the code shows it:
 * the import the name is, or one a declaration around it holds (`write-declarations.ts`) — an
 * alias, `const current = box`, at the top level, in a function, in a `switch`'s case or a classic
 * `for`'s head, a `var` any block of a function or of the module declares among them; a later
 * assignment of a `let`, a `var` or a parameter, `current = box`, `current ??= box`, or one that
 * takes a pattern apart, `({ box: current } = state)`; the default a parameter is given, `function
 * remember(current = box)`; a member taken apart, `const { box } = state`, or the default it is given
 * there, `const { box = fallback } = state`, of a parameter's pattern too; a member of an object it
 * is put in, `const holders = { box }`, by its key as written or computed of text or a number; a
 * static field of a class, `class Holders { static current = box }`; a member a namespace exports,
 * `namespace holders { export const current = box }`; the namespace an awaited `import('x')` answers, or CommonJS's `require('x')`. Each is followed to the import by the
 * keys the code reads off it, one at a time: an object it is put in takes one, a namespace one, the
 * export or the member it names, and an import of anything else holds the rest, which the module
 * that declares it is asked for in turn (`cross-writes.ts`). A source-known synchronous helper's
 * returns, and an awaited async helper's fulfillment, retain those same lexical import origins,
 * separately from its callable's or returned Promise's own properties.
 * A source return of its own fixed formal binding, whole or selected by source-known member keys,
 * also retains that invocation's finite actual argument and binding/member path. Other parameter
 * flow, a `for … of`'s, a `for … in`'s or a `catch`'s variable is not followed: each call or pass
 * is handed it anew, as the route's own check (`kept`) reads it — but for what a construction
 * handed, which a `for … of`'s variable and a parameter of a function handed to a member of an
 * instance may hold (`write-kept-iteration-origins.ts`) — and what a call hands a function that
 * may write it is written at the call (`write-handed-values.ts`).
 */

/** The operators whose value is one of their operands: `&&`, `||`, `??`, and their assignments. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/**
 * What a follow has followed: of each name a declaration declares, the paths it followed it by, each
 * once — `[]`, the name whole, holding what any other does.
 */
type Seen = Map<Node, Set<string>> & {
  readonly copying?: Node;
  readonly returning?: true;
  readonly awaitedAt?: readonly number[];
  readonly elements?: true;
  readonly unread?: UnreadKeys;
};

/**
 * How many paths a follow takes one name by before it follows the name whole, once, instead; and
 * how many selectors it keeps below an unread key.
 */
const FOLLOWED = { paths: 8, unreadTail: 8, wholes: 8 } as const;

/**
 * The imports `value` is, or holds, of the keys `path` reads off it. What an awaited value was made
 * of is read in a scene of its own for each way it is reached, so a chain of promises that each
 * wrap the one before in both arms of a conditional doubled its reads with every layer: those reads
 * count as one follow of the awaited value (`followedWithin`), and past the bound it holds what the
 * code does not show.
 */
export function heldByValue(
  value: Expression,
  path: readonly string[],
  seen: Seen = new Map(),
): readonly HeldImport[] {
  const selection = membersOff(value, seen.awaitedAt ?? []);
  let source = unwrapped(value);
  while (isAwaitExpression(source)) source = unwrapped(source.expression);
  const inputs = [
    ...thenableThisSources(value),
    ...(selection.awaitedAt.includes(selection.keys.length) ? awaitedHolderInputs(source) : []),
  ];
  const marker = `with-resolvers:${originQuery(path, seen)}`;
  const visited = seen.get(source) ?? new Set<string>();
  let resolved: readonly HeldImport[] = [];
  if (inputs.length > 0 && !visited.has(marker)) {
    visited.add(marker);
    seen.set(source, visited);
    const awaited = awaitedContext(seen, selection.awaitedAt);
    const shifted = shiftedContext(awaited, selection.keys.length);
    resolved = followedWithin(source, () => {
      return inputs.flatMap((input) =>
        rootedIn(input, heldByValue(input, path, returnedContext(shifted))),
      );
    });
  }
  const prior = [...resolved, ...heldByValueOrdinary(value, path, seen)];
  return [...prior, ...heldByRetainedNative(value, path, seen, heldByValue)];
}

/**
 * The selectors from the first unread key of `full`, at most `FOLLOWED.unreadTail` of them: a
 * follow that reads an unread key of a name whose value is that name's member again (`proto[key] =
 * old` where `old = proto[key]`) adds one each time round, and a tail that grew each time would
 * give every pass a query of its own. A shorter tail reads more of what is below, never less.
 */
function unreadTail(full: Keys, from: number): Keys {
  return full.slice(from, from + FOLLOWED.unreadTail);
}

/** Resolves `value`'s own member keys, known prefix, and shifted unread-key tail. */
function ordinarySelection(
  value: Expression,
  path: readonly string[],
  seen: Seen,
): {
  readonly at: Expression;
  readonly own: number;
  readonly full: Keys;
  readonly asked: readonly string[];
  readonly context: Seen;
} {
  const { keys, of: at, awaitedAt } = membersOff(value, seen.awaitedAt ?? []);
  const active =
    seen.unread !== undefined && seen.unread.offset <= path.length ? seen.unread : undefined;
  const incoming: Keys =
    active === undefined ? path : [...path.slice(0, active.offset), ...active.tail];
  const full: Keys = [...keys, ...incoming];
  const asked = knownKeys(full);
  const base = elementContext(
    unknownProxyMember(at, value, awaitedContext(seen, awaitedAt), keys),
    seen.elements === true || full.includes(undefined),
  );
  const context =
    active !== undefined || full.includes(undefined)
      ? unreadContext(base, { offset: asked.length, tail: unreadTail(full, asked.length) })
      : base;
  return { at, own: keys.length, full, asked, context };
}

/** Preserve ordinary source origins alongside a selected resolver result. */
function heldByValueOrdinary(
  value: Expression,
  path: readonly string[],
  seen: Seen,
): readonly HeldImport[] {
  // A member read off a value: what the value holds, of the keys read off it, then `path`.
  const { at, own, full, asked, context } = ordinarySelection(value, path, seen);
  if (isConditionalExpression(at)) {
    return [
      ...heldByValue(at.whenTrue, asked, context),
      ...heldByValue(at.whenFalse, asked, context),
    ];
  }
  if (isBinaryExpression(at) && EITHER.has(at.operatorToken.kind)) {
    return [...heldByValue(at.left, asked, context), ...heldByValue(at.right, asked, context)];
  }
  if (isObjectLiteralExpression(at)) {
    return heldByLiteralMembers(at, asked, context, heldByValue);
  }
  if (isArrayLiteralExpression(at)) {
    const elements = arrayOrigins(at, asked).flatMap(({ value: element, path: rest, consumed }) => {
      const contained = containedContext(context, asked.length === 0);
      const each = elementContext(contained, context.elements === true || consumed === 0);
      return heldByValue(element, rest, shiftedContext(each, consumed));
    });
    return [...heldByLentToArray(at, asked, context, heldByValue), ...elements];
  }
  if (isClassExpression(at)) {
    return [
      ...heldByStatics(at, asked, context, heldByValue),
      ...heldByLentToValue(at, asked, context, heldByValue),
    ];
  }
  if (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword) {
    const owner = staticOwner(at);
    if (owner === undefined) return [];
    return at.kind === SyntaxKind.SuperKeyword
      ? heldByBases(owner, asked, containedContext(context), heldByValue)
      : heldByStatics(owner, asked, context, heldByValue);
  }
  const loaded = namespaceOf(at);
  if (loaded !== undefined) {
    return [selected({ name: '*', specifier: loaded }, listKeys(asked, seen, 1))];
  }
  return isIdentifier(at)
    ? heldByName(at, asked, context)
    : [
        ...heldByCreated(at, asked, context, {
          keys: full,
          own,
          inherited: seen.elements === true,
        }),
        ...importedObjectOrigins(at, asked, context, heldByValue),
        ...heldByLentToValue(at, asked, context, heldByValue),
      ];
}

/** A source helper's returned holder, or what native Object.create retains from its inputs. */
function heldByCreated(
  at: Expression,
  path: readonly string[],
  seen: Seen,
  selection: { readonly keys: Keys; readonly own: number; readonly inherited: boolean },
): readonly HeldImport[] {
  const array = heldByArrayConstruction({ value: at, path, scene: seen, selection }, heldByValue);
  if (array !== undefined) return array;
  const cause = heldByErrorCause(at, path, seen, heldByValue);
  if (cause !== undefined) return cause;
  const converted = nativeObjectInput(at);
  if (converted !== undefined) {
    const prior = isCallExpression(at) ? heldByCall(at, path, seen, heldByValue) : [];
    const retained = heldByValue(converted, path, seen).map((each) => convertedOrigin(each, path));
    return [...prior, ...retained];
  }
  if (isNewExpression(at))
    return [
      ...heldByBackingView(at, path, seen, heldByValue),
      ...heldByCollectionInput(at, path, seen, heldByValue),
    ];
  if (isTaggedTemplateExpression(at)) return heldByCall(at, path, seen, heldByValue);
  if (!isCallExpression(at)) return [];
  const reflected = heldByNativeResult(at, path, seen, heldByValue);
  if (reflected !== undefined) return reflected;
  const method = unwrapped(at.expression);
  if (
    path[0] === 'value' &&
    (isPropertyAccessExpression(method) || isElementAccessExpression(method)) &&
    frameMemberName(method) === 'next' &&
    at.arguments.length === 0
  ) {
    return iteratorResultOrigins(at, path, seen, heldByValue);
  }
  const assigned = heldByAssignedResult(at, path, seen, heldByValue);
  if (assigned !== undefined) return assigned;
  return (
    heldByCreatedObject(at, path, seen, heldByValue) ?? heldByProxyCall(at, path, seen, heldByValue)
  );
}

/**
 * What each name a declaration declares holds of each path, as a follow that starts at it finds it,
 * whole: kept for each read of the name after, as `heldByDeclaration` reads it.
 */
const HELD = new WeakMap<Node, Map<string, readonly HeldImport[]>>();

/** The mark of a name followed no further in a follow (`unfollowedOf`). */
const UNFOLLOWED = 'unfollowed';

/** The files a follow of a name they declare was given up in (`followGivenUpIn`). */
const GIVEN_UP = new WeakSet<SourceFile>();

/**
 * Whether a follow of a name `sourceFile` declares was given up (`unfollowedOf`): what its code may
 * hold is then not known — what a module it loads as it runs holds, what a call of another module's
 * answers — and the scan of what modules write reads it as code the walk does not follow, which
 * may write anything (`writtenAcross`).
 */
export function followGivenUpIn(sourceFile: SourceFile): boolean {
  return GIVEN_UP.has(sourceFile);
}

/**
 * What a name `declaration` declares is taken to hold once it is followed no further: whatever its
 * module imports, any of it whole, said once in a follow (`followed`) and nothing more after — and
 * its file is noted (`followGivenUpIn`), for what no import of it names.
 */
function unfollowedOf(
  declaration: Variable | FunctionDeclaration,
  followed: Set<string>,
): readonly HeldImport[] {
  GIVEN_UP.add(declaration.getSourceFile());
  if (followed.has(UNFOLLOWED)) return [];
  followed.add(UNFOLLOWED);
  const imports = [...importsIn(declaration.getSourceFile()).values()];
  return imports.map((imported) => ({ imported, path: [] }));
}

/** The imports a variable or function `declaration` retains under the selected member path. */
function heldByDeclaration(
  declaration: Variable | FunctionDeclaration,
  name: string,
  path: readonly string[],
  seen: Seen,
): readonly HeldImport[] {
  if (declaration.name === undefined) return [];
  // A pattern declares each of its names by an identifier of its own: each is followed on its own.
  const declared =
    bindingIdentifiers(declaration.name).find((each) => each.text === name) ?? declaration;
  const asked = originQuery(path, seen);
  const whole =
    seen.copying === undefined && seen.returning !== true
      ? HELD.get(declared)?.get(asked)
      : undefined;
  if (whole !== undefined) return whole;
  const followed = seen.get(declared) ?? new Set<string>();
  if (followed.has(asked) || followed.has(originQuery([], seen))) return [];
  // A name given a member of itself, `local = local.item`, is asked of a longer path at each turn,
  // and of an await or an unread key one place further on (`originQuery`), which no turn repeats.
  // Past as many follows of it whole as of its paths it is followed no further, and held to hold
  // anything its module imports — and its file to be code the walk does not follow, which may
  // write anything (`followGivenUpIn`): nothing an arm past the bound would reach is left out.
  if (followed.size >= FOLLOWED.paths + FOLLOWED.wholes) {
    seen.set(declared, followed);
    return unfollowedOf(declaration, followed);
  }
  // A follow that starts here finds all the name holds; one that passes through may cut a cycle short.
  const starts = seen.size === 0;
  // Past a few paths of one name, it is followed whole: what it holds of any path is among that.
  const by = followed.size < FOLLOWED.paths ? path : [];
  followed.add(originQuery(by, seen));
  seen.set(declared, followed);
  const values = declaredValues(declaration, name, declared);
  const assigned = (isIdentifier(declared) ? membersGiven(declared, seen.copying) : []).flatMap(
    (member) => heldByAssignedMember(member, by, seen, heldByValue),
  );
  // A prototype given later holds what the name inherits of any path.
  const inherited = (isIdentifier(declared) ? prototypesGiven(declared, seen.copying) : []).flatMap(
    ({ keys, value }) => {
      return heldByValue(
        value,
        knownKeys([...keys, ...by]),
        shiftedContext(containedContext(seen), 0, keys.length),
      );
    },
  );
  const held = [
    ...assigned,
    ...inherited,
    ...heldByKeptPasses(declaration, name, seen, heldByValue),
    ...values.flatMap(({ keys, value }) =>
      heldByValue(value, knownKeys([...keys, ...by]), shiftedContext(seen, 0, keys.length)),
    ),
  ];
  if (starts && seen.copying === undefined && seen.returning !== true) {
    const byPath = HELD.get(declared) ?? new Map<string, readonly HeldImport[]>();
    byPath.set(asked, held);
    HELD.set(declared, byPath);
  }
  return held;
}

/** Whether `declaration`, a statement of a namespace's, carries `export`: a member of it. */
function isExported(declaration: Node): boolean {
  const { modifiers } = declaration as { readonly modifiers?: readonly Node[] };
  return modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true;
}

/** The names of the variables and the namespaces `block`, a namespace's, exports: what may hold. */
function exportedNames(block: ModuleBlock): readonly string[] {
  const names = block.statements.flatMap((statement): readonly string[] => {
    if (!isExported(statement)) {
      return [];
    }
    if (isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap(({ name }) =>
        bindingIdentifiers(name).map((each) => each.text),
      );
    }
    return (isModuleDeclaration(statement) ||
      isClassDeclaration(statement) ||
      isFunctionDeclaration(statement) ||
      (isImportEqualsDeclaration(statement) && !statement.isTypeOnly)) &&
      statement.name !== undefined &&
      isIdentifier(statement.name)
      ? [statement.name.text]
      : [];
  });
  return [...new Set(names)];
}

/**
 * The imports what `block`, a namespace's, exports as `name` holds of the keys `path` reads off it:
 * a variable's, or the namespaces' of the name in turn; none of what it keeps to itself.
 */
function heldByMember(
  block: ModuleBlock,
  name: string,
  path: readonly string[],
  seen: Seen,
): readonly HeldImport[] {
  const declared = declaredAt(block, name);
  if (declared?.alias !== undefined && isExported(declared.alias)) {
    return heldByAlias(declared.alias, path, seen);
  }
  if (declared?.namespaces !== undefined) {
    const exported = declared.namespaces.filter((each) => isExported(each));
    return heldByNamespaces(exported, path, seen);
  }
  if (declared?.own !== undefined && isExported(declared.own)) {
    return heldByOwn(declared.own, path, seen);
  }
  const variable = declared?.variable;
  return variable !== undefined && isExported(variable.parent.parent)
    ? heldByDeclaration(variable, name, path, seen)
    : [];
}

/**
 * The imports what `namespaces` — the declarations of one name, merged — export hold of the keys
 * `path` reads off them: the member the first key names, of the keys past it; every member, where it
 * reads none. A dotted namespace, `namespace holders.inner`, exports the inner one.
 */
function heldByNamespaces(
  namespaces: readonly ModuleDeclaration[],
  path: readonly string[],
  seen: Seen,
): readonly HeldImport[] {
  const [key, ...rest] = path;
  const statics: HeldImport[] = [];
  for (const namespace of namespaces) {
    namespace.parent.forEachChild((node) => {
      if (
        (isClassDeclaration(node) || isFunctionDeclaration(node)) &&
        node.name?.text === namespace.name.text
      ) {
        statics.push(...heldByOwn(node, path, seen));
      }
    });
  }
  return [
    ...statics,
    ...namespaces.flatMap(({ body }): readonly HeldImport[] => {
      if (body === undefined) {
        return [];
      }
      if (isModuleDeclaration(body)) {
        return key === undefined || key === body.name.text
          ? heldByNamespaces([body], rest, shiftedContext(containedContext(seen), 1))
          : [];
      }
      const names = key === undefined ? exportedNames(body) : [key];
      return names.flatMap((name) =>
        heldByMember(body, name, rest, shiftedContext(containedContext(seen), 1)),
      );
    }),
  ];
}

/** The imports an internal TypeScript import alias names through its literal qualified path. */
function heldByAlias(
  alias: ImportEqualsDeclaration,
  path: readonly string[],
  seen: Seen,
): readonly HeldImport[] {
  const reference = importAliasOf(alias, path, seen);
  return reference === undefined ? [] : heldByName(reference.name, reference.path, seen);
}

/** The imports a source class or function declaration retains under its own data properties. */
function heldByOwn(value: Node, path: readonly string[], seen: Seen): readonly HeldImport[] {
  const lent = heldByLentToValue(value, path, seen, heldByValue);
  if (isClassDeclaration(value) || isClassExpression(value))
    return [...heldByStatics(value, path, seen, heldByValue), ...lent];
  return isFunctionDeclaration(value) && value.name !== undefined
    ? [...heldByDeclaration(value, value.name.text, path, seen), ...lent]
    : lent;
}

/**
 * The keys an import is read at, where the scene reads it for the elements of a list (a native
 * copy's element, a spread, an iteration: `scene.elements`) and `path` is the keys below an element.
 * Those are not the keys of the list, but the compile cannot tell, of an import, that it is a list:
 * `settings.nested` of `copy[0].settings.nested` would name the member `settings` of the import, and
 * the module that exports a list reads it as the position `settings` and the key `nested` of each
 * element, missing an import nested under `settings`. The import is read whole, as for an unknown
 * position (`kept` leading keys name the export a namespace holds), unless the scene still names the
 * position as unread, which `path` then includes.
 */
function listKeys(path: readonly string[], scene: Seen, kept = 0): readonly string[] {
  const { unread } = scene;
  return scene.elements === true && (unread === undefined || unread.offset > path.length)
    ? path.slice(0, kept)
    : path;
}

/**
 * The imports `name`, read where it stands, holds of the keys `path` reads off it: the import it
 * is, or what the declaration around it holds — a variable, or the namespaces of the name.
 */
function heldByName(name: Identifier, path: readonly string[], seen: Seen): readonly HeldImport[] {
  return [...ownReturnImports(name, path, seen), ...heldByDeclaredName(name, path, seen)];
}

/** The imports retained by the lexical declaration, beside a return view's own binding origin. */
function heldByDeclaredName(
  name: Identifier,
  path: readonly string[],
  seen: Seen,
): readonly HeldImport[] {
  const declaring = declaringOf(name);
  if (declaring?.alias !== undefined) {
    return heldByAlias(declaring.alias, path, seen);
  }
  if (declaring?.imported !== undefined) {
    return [
      selected(declaring.imported, listKeys(path, seen, declaring.imported.name === '*' ? 1 : 0)),
    ];
  }
  if (declaring?.namespaces !== undefined) {
    return heldByNamespaces(declaring.namespaces, path, seen);
  }
  if (declaring?.own !== undefined) return heldByOwn(declaring.own, path, seen);
  const variable = declaring?.variable;
  if (variable === undefined) return heldByKeptLoop(name, seen, heldByValue);
  const held = heldByDeclaration(variable, name.text, path, seen);
  // A formal may be handed any value, which may inherit what a module lends.
  if (!isParameterDeclaration(variable)) return held;
  return [...held, ...heldByLentToUnknown(variable, path, seen, heldByValue)];
}

/**
 * The imports the top level of `sourceFile` holds under `name`, of the keys `path` reads off it, and
 * whether it holds something of its own there: what a module exports by a name of its own.
 */
export function heldAtTop(
  sourceFile: SourceFile,
  name: string,
  path: readonly string[],
  scene: Seen = new Map(),
): { readonly imports: readonly HeldImport[]; readonly own: boolean } {
  const declared = declaredAt(sourceFile, name);
  if (declared === undefined) {
    const imported = importsIn(sourceFile).get(name);
    return { imports: imported === undefined ? [] : [selected(imported, path)], own: false };
  }
  if (declared.alias !== undefined) {
    const imports = heldByAlias(declared.alias, path, scene);
    return { imports, own: imports.every(({ fromCall }) => fromCall === true) };
  }
  const { namespaces, variable } = declared;
  if (namespaces !== undefined) {
    // A namespace is an object of the module's own, which holds what its members hold besides.
    return { imports: heldByNamespaces(namespaces, path, scene), own: true };
  }
  if (variable === undefined) {
    const imports = declared.own === undefined ? [] : heldByOwn(declared.own, path, scene);
    return { imports, own: true };
  }
  const imports = heldByDeclaration(variable, name, path, scene);
  // An object or an array the module makes holds what is put in it, and is its own besides.
  const value = variable.initializer === undefined ? undefined : unwrapped(variable.initializer);
  const made =
    value === undefined || isObjectLiteralExpression(value) || isArrayLiteralExpression(value);
  return { imports, own: imports.every(({ fromCall }) => fromCall === true) || made };
}
