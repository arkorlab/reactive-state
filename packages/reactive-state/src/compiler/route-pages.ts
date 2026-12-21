import {
  type CallExpression,
  type ImportDeclaration,
  isExportDeclaration,
  isExternalModuleReference,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isIdentifier,
  isNamedImports,
  isNamedExports,
  isNamespaceImport,
  isStringLiteral,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { browserOnlyIn } from './browser-only.ts';
import type { DatabaseExport } from './database-handle.ts';
import { defaultImportNames } from './default-imports.ts';
import { discardedRead } from './discarded-binding-read.ts';
import type { CompiledComponent } from './emit-app.ts';
import { failIn } from './errors.ts';
import {
  callsRequire,
  heldRequireIn,
  isImport,
  literalSpecifier,
  moduleGlob,
} from './load-specifiers.ts';
import type { ChildJudgement } from './manifest.ts';
import type { ModuleClass, Modules } from './modules.ts';
import { type PageRender, pageRenderOf } from './page-render.ts';
import { pageShapeOf } from './page-shape.ts';
import type { Facts } from './reach-facts.ts';
import type { Reach } from './reach.ts';
import { importedAt } from './read-declarations.ts';
import type { Readings } from './readings.ts';
import type { AppLayout, PageEntry, RouteName } from './route-scan.ts';
import { isTypeOnly, readsBinding } from './scope.ts';

/**
 * A page of the application, read for the root it renders: a page of a root of its route's params
 * alone, in one of the two shapes such a page is written in (`page-shape.ts`), whose document may be
 * one artifact for every visitor; or a page of one reactive root of more than those — its search
 * params, constants (`page-render.ts`) — which is the request's, registered all the same so that
 * the root's entry names its route, and the route's guards are run wherever the root renders.
 */

export interface RoutingContext {
  readonly appDir: string;
  readonly outDir: string;
  readonly modules: Modules;
  readonly components: readonly CompiledComponent[];
  /**
   * The application's database, where the compile resolves the one it names: what is written
   * through its Drizzle is a commit the authority tracks, which no route's judgement takes for
   * state kept.
   */
  readonly database: DatabaseExport | undefined;
  /**
   * The modules the build's outputs import by a name the build was given (`registeredRoots`): files
   * the application runs (`filesRun`), whatever imports them. None of a build that shares nothing,
   * which judges no route and reads no module for it.
   */
  readonly registered: readonly string[];
  /** Runs `run`, recording what it refuses. */
  readonly attempt: <T>(run: () => T) => T | undefined;
  /**
   * Each component's judgement as a shared child (`childJudgements`), by id, of `roots`, the files
   * the application runs (`filesRun`) — its route middleware's among them, which the routes'
   * reading compiles first: what a shell's tree renders of them inside a `<Suspense>` is every
   * visitor's, and no hole (`judgeShell`).
   */
  readonly childrenOf: (
    roots: readonly string[],
    reach: Reach,
  ) => ReadonlyMap<string, ChildJudgement>;
  /**
   * Whether the application turned sharing off (`share: false`): no route's view is every visitor's,
   * and none is a shell.
   */
  readonly unshared?: boolean | undefined;
  /** Whether the caller reads no shell, so that none is judged (`CompileOptions.shells`). */
  readonly unshelled?: boolean | undefined;
  /** Whether the application reads its own sessions (`session`): none of its routes is a shell. */
  readonly ownSessions?: boolean | undefined;
  readonly layout?: AppLayout | undefined;
  readonly judged?: Map<string, Facts> | undefined;
  /**
   * What answers the judgement's questions of the application's code — of each `Reach` the routes
   * and the children are judged by, and of what a route middleware's statements read that nothing
   * tracks (`Readings.sharing`): the loader's (`Modules.readings`) where none is given.
   */
  readonly sharing?: Readings['sharing'] | undefined;
}

/** A page of one reactive root, read: the route it registers, its root, and the root's props. */
export interface ShapedPage {
  readonly page: PageEntry;
  readonly name: RouteName;
  readonly root: string;
  /** Where what is refused of the root it renders stands: its first element. */
  readonly element: Node;
  /** Each of the root's props the page gives a param of the route as it is, by the param. */
  readonly props: Readonly<Record<string, string>>;
  /** Whether the page awaits its params, or its search params, outside any `<Suspense>`. */
  readonly blocking: boolean;
  /**
   * A page of a root of its params alone, and what it runs beside rendering the root (a document
   * that may be shared); or why the route is the request's.
   */
  readonly exact: { readonly beside: string | undefined } | { readonly reason: string };
}

/** The params of the page's route its root is not given, in the order the route names them. */
export function paramsNotGiven(shaped: Pick<ShapedPage, 'name' | 'props'>): readonly string[] {
  const given = new Set(Object.values(shaped.props));
  return shaped.name.params.filter((param) => !given.has(param));
}

/** Why a page of one root of more than its route's params is the request's, in a few words. */
function reasonOf(render: PageRender, root: string): string {
  if (render.given.length > 0) {
    const given = render.given.map((name) => `\`${name}\``).join(', ');
    return `\`${root}\` is given props beside its route's params (${given})`;
  }
  return render.searched
    ? 'the page reads its `searchParams`'
    : 'the page renders more than its root of its params';
}

/** The page's root, where it renders one the compile compiled, and its props. */
export function shapedPage(
  page: PageEntry,
  context: RoutingContext,
  compiled: ReadonlySet<string>,
): ShapedPage | undefined {
  const name = page.route;
  if (name === undefined) {
    return undefined;
  }
  const { modules } = context;
  const rootOf = (specifier: string): string | undefined => {
    const target = modules.targetOf(specifier, page.file);
    const { id } = target;
    return id !== undefined && target.kind === 'component' && compiled.has(id) ? id : undefined;
  };
  const routed = (destructured: readonly string[]): boolean =>
    destructured.every((param) => name.params.includes(param));
  const { sourceFile } = modules.parse(page.file, false);
  const shape = pageShapeOf(sourceFile);
  const exact = shape === undefined ? undefined : rootOf(shape.specifier);
  // What is registered is read whole: a page that does not parse is refused, not registered.
  if (shape !== undefined && exact !== undefined && routed(shape.destructured)) {
    modules.parse(page.file, true);
    const { beside, blocking, element, props } = shape;
    return { blocking, element, exact: { beside }, name, page, props, root: exact };
  }
  const render = pageRenderOf(sourceFile, (specifier) => rootOf(specifier) !== undefined);
  const root = render === undefined ? undefined : rootOf(render.specifier);
  const [element] = render?.elements ?? [];
  if (
    render === undefined ||
    root === undefined ||
    element === undefined ||
    !routed(render.destructured)
  ) {
    return undefined;
  }
  modules.parse(page.file, true);
  const reason = reasonOf(render, root);
  const { blocking, props } = render;
  return { blocking, element, exact: { reason }, name, page, props, root };
}

/** Whether an import brings a value, rather than types alone or only a module's side effects. */
function importsValue(statement: ImportDeclaration, read: ReadonlySet<string>): boolean {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) return false;
  if (clause.name !== undefined && read.has(clause.name.text)) return true;
  const named = clause.namedBindings;
  return (
    named !== undefined &&
    (isNamespaceImport(named)
      ? read.has(named.name.text)
      : isNamedImports(named) &&
        named.elements.some((element) => !element.isTypeOnly && read.has(element.name.text)))
  );
}

/** Runtime reads of the page's imported bindings, excluding erased uses and lexical shadows. */
function importedReads(sourceFile: SourceFile): ReadonlySet<string> {
  const read = new Set<string>();
  const visit = (at: Node): void => {
    if (
      isImportDeclaration(at) ||
      (isImportEqualsDeclaration(at) && isExternalModuleReference(at.moduleReference)) ||
      isTypeOnly(at)
    )
      return;
    if (
      isIdentifier(at) &&
      readsBinding(at) &&
      !discardedRead(at) &&
      importedAt(at, at.text) !== undefined
    ) {
      read.add(at.text);
    }
    at.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return read;
}

/**
 * Reactive roots reached through page imports, stopping at each component's authority boundary,
 * through `reach`: one of no database, which the pages of one check share.
 */
export function rootsImported(
  page: Pick<PageEntry, 'file'>,
  modules: Modules,
  reach: Reach,
  guarded = false,
): readonly { readonly root: string; readonly at: Node }[] {
  const { sourceFile } = modules.parse(page.file, false);
  const inspect = guarded
    ? (file: string) => {
        checkLoadedFile(file, modules);
      }
    : undefined;
  inspect?.(page.file);
  const read = importedReads(sourceFile);
  const imported = sourceFile.statements.flatMap((statement) => {
    if (
      !isImportDeclaration(statement) ||
      !isStringLiteral(statement.moduleSpecifier) ||
      !importsValue(statement, read)
    ) {
      return [];
    }
    const clause = statement.importClause;
    const named = clause?.namedBindings;
    const namespace =
      clause?.phaseModifier !== SyntaxKind.TypeKeyword &&
      named !== undefined &&
      isNamespaceImport(named) &&
      read.has(named.name.text);
    const target = modules.targetOf(statement.moduleSpecifier.text, page.file);
    if (target.kind === 'component') {
      return target.id !== undefined &&
        (namespace || defaultImportNames(statement).some((name) => read.has(name.text)))
        ? [{ at: statement, root: target.id }]
        : [];
    }
    if (target.file === undefined) return [];
    const roots = reach.renderedComponents([target.file], true, inspect);
    return [...roots].map((root) => ({ at: statement, root }));
  });
  return [...imported, ...rootsLoaded(sourceFile, modules, reach, { inspect, read })];
}

/** Runtime import assignments and value-bearing re-exports retain their original module edge. */
function declaredLoad(at: Node, read: ReadonlySet<string>): string | undefined {
  if (isImportEqualsDeclaration(at)) {
    const reference = at.moduleReference;
    return !at.isTypeOnly &&
      read.has(at.name.text) &&
      isExternalModuleReference(reference) &&
      isStringLiteral(reference.expression)
      ? reference.expression.text
      : undefined;
  }
  if (!isExportDeclaration(at) || at.isTypeOnly) return undefined;
  const clause = at.exportClause;
  if (
    clause !== undefined &&
    isNamedExports(clause) &&
    !clause.elements.some((each) => !each.isTypeOnly)
  )
    return undefined;
  return at.moduleSpecifier !== undefined && isStringLiteral(at.moduleSpecifier)
    ? at.moduleSpecifier.text
    : undefined;
}

/** Whether `at` loads a module as it runs: `import(…)`, or a call of CommonJS's `require`. */
function nativeModuleLoad(at: Node): at is CallExpression {
  return isImport(at) || callsRequire(at);
}

/**
 * Literal module loads keep their source location without guessing a computed specifier: a literal
 * is one past the parentheses and the assertions around it.
 */
function loadedSpecifier(at: Node, read: ReadonlySet<string>): string | undefined {
  const declared = declaredLoad(at, read);
  if (declared !== undefined) return declared;
  return nativeModuleLoad(at) ? literalSpecifier(at.arguments[0]) : undefined;
}

/**
 * Whether `at` loads a module it does not name: a native load of a specifier that is no literal, or a
 * bundler's load of what a pattern matches (`moduleGlob`).
 */
function loadsUnnamed(at: Node): boolean {
  return nativeModuleLoad(at)
    ? literalSpecifier(at.arguments[0]) === undefined
    : moduleGlob(at) !== undefined;
}

/** Why a load the compile cannot name is refused of a page under a route guard. */
const UNNAMED =
  'The compile cannot name a server module load under a route guard: a root it renders could have no registered route, so the guard would be left out where the root renders.';

/**
 * Refuses an unnamed server load whose possible roots cannot retain their enclosing guard: one whose
 * specifier is no literal, and a read of `require` that is no call of it (`heldRequireIn`), which may
 * load any module.
 */
function checkLoadedFile(file: string, modules: Modules): void {
  const { sourceFile } = modules.parse(file, false);
  const fail = failIn(sourceFile, modules.nameOf(file));
  const skips = browserOnlyIn(sourceFile);
  const held = heldRequireIn(sourceFile, skips);
  if (held !== undefined) {
    fail(
      `${UNNAMED} \`require\` is read here otherwise than to call it, so it may load any module: load the module by \`require('./x')\` or an \`import\`, or keep the load in browser-only code.`,
      held,
    );
  }
  const pending: Node[] = [sourceFile];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (skips(at)) continue;
    if (loadsUnnamed(at)) {
      fail(`${UNNAMED} Use a literal module specifier, or keep the load in browser-only code.`, at);
    }
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
}

/** The roots an explicitly loaded local module can render, at the authority boundary. */
function loadedComponents(
  target: ModuleClass,
  reach: Reach,
  inspect: ((file: string) => void) | undefined,
): readonly string[] {
  if (target.kind === 'component') return target.id === undefined ? [] : [target.id];
  return target.file === undefined
    ? []
    : [...reach.renderedComponents([target.file], true, inspect)];
}

/** The page's literal module loads, including those inside its local rendering functions. */
function rootsLoaded(
  sourceFile: SourceFile,
  modules: Modules,
  reach: Reach,
  context: {
    readonly read: ReadonlySet<string>;
    readonly inspect: ((file: string) => void) | undefined;
  },
): readonly { readonly root: string; readonly at: Node }[] {
  const { inspect, read } = context;
  const roots: { readonly root: string; readonly at: Node }[] = [];
  const pending: Node[] = [sourceFile];
  const skips = browserOnlyIn(sourceFile);
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (skips(at)) continue;
    const specifier = loadedSpecifier(at, read);
    if (specifier !== undefined) {
      const target = modules.targetOf(specifier, sourceFile.fileName);
      for (const root of loadedComponents(target, reach, inspect)) roots.push({ at, root });
    }
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return roots;
}
