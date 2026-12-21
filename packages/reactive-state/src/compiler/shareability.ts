import { realpathSync } from 'node:fs';

import {
  isBindingElement,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isIdentifier,
  isInterfaceDeclaration,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  isSourceFile,
  isTypeAliasDeclaration,
  isTypeParameterDeclaration,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import type { CompiledComponent } from './emit-app.ts';
import type { ImportBinding } from './imports.ts';
import { handedSaying, keptPast, keptReached, keptSaying, possibleSaying } from './kept-reason.ts';
import { librarySaying, listedSaying } from './library-reason.ts';
import { loadedReason } from './loaded-reason.ts';
import type { ChildJudgement } from './manifest.ts';
import type { MiddlewareSplit } from './middleware.ts';
import type { Modules } from './modules.ts';
import { type ChildFacts, type Facts, mergedFacts } from './reach-facts.ts';
import type { Reach } from './reach.ts';
import type { WrapperFile } from './route-scan.ts';
import { isTypeNode } from './type-nodes.ts';

/**
 * Whether a route's document may be one artifact every visitor is answered with — judged of its
 * code, conservatively, before anything runs: its root and every component the root renders, the
 * guards of the route middleware around it, the page and what renders around it in its document,
 * and every reactive component those render, judged as the root's are. It may not where any of
 * them reads the session's identity, an input nothing tracks (the clock, randomness, the network),
 * a library, or the request, or keeps what a function of its writes between calls, or, beside
 * Drizzle's builders, reaches a module that runs, as it loads, code that can read the database or
 * make a query builder (`closed-at-load.ts`) — the reason names it and says what to do — or where
 * a component holds a state the page writes, or renders of a page's state. Where it may not, why,
 * in a few words: the route is rendered for each request, as before.
 * The authority checks a shared render of the root as it runs it besides, and drops to the
 * request's where the code reaches what this did not see; what renders around the root it does not
 * run, and this judgement is all that stands for it.
 */

/** A route middleware, as what it reaches is judged. */
export interface JudgedMiddleware {
  readonly split: MiddlewareSplit;
  /** What its guard reaches. */
  readonly facts: Facts;
}

export interface RouteAround {
  /** The root's id. */
  readonly root: string;
  /** The route middleware around the page, outermost first. */
  readonly chain: readonly JudgedMiddleware[];
  /** The layouts, templates and loading states around the page, outermost first. */
  readonly wrappers: readonly WrapperFile[];
  /** The access fallback elements serialized in this route's Flight document. */
  readonly fallbacks: readonly string[];
  /** The page's file, and what it runs beside rendering the root. */
  readonly page: { readonly file: string; readonly beside: string | undefined };
}

export interface Judging {
  readonly components: ReadonlyMap<string, CompiledComponent>;
  readonly modules: Modules;
  readonly reach: Reach;
  /**
   * Every file of the application's the authority or Next.js runs — its components, pages, layouts,
   * route middleware and route handlers — where a write to what a route reads may be made, whichever
   * route's it is (`Reach.writtenIn`).
   */
  readonly roots: readonly string[];
  /** What each component reaches, as judged once. */
  readonly judged: Map<string, Facts>;
  /**
   * Whether a shell is judged (`judgeShell`): what a shared child's code reaches holds then besides
   * a name a module holds a value by (`ChildFacts.held`).
   */
  readonly shell?: true;
}

/** What a route is judged: shared, or why not. */
export type Judgement =
  | { readonly shared: true }
  | { readonly shared: false; readonly reason: string };

/** The roots and every component they render, each once, in the order they are reached. */
function treeOf(
  roots: Iterable<string>,
  components: ReadonlyMap<string, CompiledComponent>,
): readonly CompiledComponent[] {
  const found: CompiledComponent[] = [];
  const seen = new Set<string>();
  const queue = [...roots];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const compiled = components.get(id);
    if (compiled === undefined || seen.has(id)) {
      continue;
    }
    seen.add(id);
    found.push(compiled);
    queue.push(...new Set(compiled.sides.refs.components.values()));
  }
  return found;
}

/**
 * A component's imports: those its program reads at run time (`server`), and the rest
 * (`rendered`) — what its browser part reads, and what it renders by reference.
 */
function bindingsOf(compiled: CompiledComponent): {
  readonly server: readonly ImportBinding[];
  readonly rendered: readonly ImportBinding[];
} {
  const { component, sides } = compiled;
  const bindings = component.modules.flatMap((module) => module.bindings);
  const authority = (binding: ImportBinding): boolean =>
    sides.authority.values.has(binding.name.text);
  return {
    rendered: bindings.filter((binding) => !authority(binding)),
    server: bindings.filter((binding) => authority(binding)),
  };
}

/**
 * What a component reaches: the imports its program reads at run time, and the application's
 * modules they reach; the inputs nothing tracks its server part reads, and what a function of it
 * keeps between calls; and the same of its browser part outside the functions it holds — what runs
 * as a page renders it, not its handlers — and of the modules the browser part imports, as the
 * server renders them too, outside the code of the browser alone (`browserFacts`); and the first
 * operation its own code, or a module its server part reaches, may call (`Reach.calledBy`) — its
 * own code read as the rest of it is: its parameters, its server part and its states whole, its
 * browser part outside the functions it holds, which run in the browser, where a call of an
 * operation is a request of its own.
 */
export function componentFacts(compiled: CompiledComponent, judging: Judging): Facts {
  const known = judging.judged.get(compiled.component.id);
  if (known !== undefined) {
    return known;
  }
  const { component } = compiled;
  const { rendered, server: bound } = bindingsOf(compiled);
  const server = [...component.server, ...component.states.map((state) => state.statement)];
  const browser: Node[] = [...component.constants, ...component.effects];
  if (component.render !== undefined) browser.push(...component.render.statements);
  const untracked = judging.reach.untrackedIn(server) ?? judging.reach.untrackedIn(browser, true);
  const kept = judging.reach.keptIn(server) ?? judging.reach.keptIn(browser, true);
  const reached = mergedFacts(
    judging.reach.bindingFacts(bound),
    judging.reach.browserFacts(rendered),
  );
  const called = judging.reach.calledBy(realpathSync(component.sourceFile.fileName), bound, {
    nodes: [...component.declaration.parameters, ...server],
    rendered: browser,
    sourceFile: component.sourceFile,
  });
  const facts = mergedFacts(reached, {
    ...(untracked !== undefined && { untracked }),
    ...(kept !== undefined && { kept }),
    ...(called !== undefined && { called }),
  });
  judging.judged.set(component.id, facts);
  return facts;
}

/** Whether `node` names a type, which reads nothing. */
function isTypePosition(node: Node): boolean {
  return (
    (isTypeNode(node) && !isExpressionWithTypeArguments(node)) ||
    isTypeAliasDeclaration(node) ||
    isInterfaceDeclaration(node) ||
    isTypeParameterDeclaration(node)
  );
}

/** The runtime key a property access or destructuring binding selects. */
function selectedKey(node: Node): Node | undefined {
  if (isElementAccessExpression(node)) return node.argumentExpression;
  if (isBindingElement(node)) return node.propertyName;
  return undefined;
}

/** A search-param identifier, or literal text inside a property selector or binding key. */
function isSearchParamsName(node: Node): boolean {
  if (isIdentifier(node)) return node.text === 'searchParams';
  if (
    !(isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) ||
    node.text !== 'searchParams'
  )
    return false;
  let within: Node = node;
  for (let at = node.parent; !isSourceFile(at); within = at, at = at.parent) {
    if (selectedKey(at) === within) return true;
  }
  return false;
}

/**
 * Whether a page or a layout names a page's search params, anywhere outside a type: as a name —
 * `searchParams`, `{ searchParams: query }` — or as text, `props['searchParams']`. A page that
 * reaches them otherwise — its props handed on, spread, taken by a rest — is no page of the shape a
 * root is shared of (`pageShapeOf`), and what reads them through a module, `useSearchParams`, the
 * modules' reach says (`Facts.query`).
 */
function readsSearchParams(sourceFile: SourceFile): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found || isTypePosition(node)) {
      return;
    }
    found = isSearchParamsName(node);
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return found;
}

/**
 * What one of the facts says of whose code it is found in, `own` the file of that code where it is
 * known: what is found in another module the party reaches is said with that module's name.
 */
type Saying = (facts: Facts, own?: string) => string | undefined;

/**
 * What code that runs as a module loads says of whose evaluation comes after it (`Facts.atLoad`):
 * of a party's own reach, `its` module's; of what is past a call, `that` module's, the
 * operation's, which the call is what brings.
 */
function loadSaying(facts: Facts, whose: 'its' | 'that'): string | undefined {
  return facts.atLoad === undefined
    ? undefined
    : `is evaluated after code that runs as ${whose} module loads, beside Drizzle's builders — ${facts.atLoad}`;
}

const SAYINGS: readonly Saying[] = [
  (facts) => {
    return facts.database === undefined
      ? undefined
      : `uses the database (\`${facts.database}\`), which the authority alone holds — render a reactive component that reads it`;
  },
  (facts) => {
    return facts.identity === undefined
      ? undefined
      : `reads the session's identity (\`${facts.identity}\`)`;
  },
  (facts) => {
    return facts.untracked === undefined
      ? undefined
      : `reads \`${facts.untracked}\`, an input nothing tracks`;
  },
  // A listed maker's answer is what a module keeps where the list does not take its read alone,
  // which is what to change, and so is said first.
  (facts, own) => listedSaying(facts.library, own) ?? (facts.kept && keptSaying(facts.kept, own)),
  (facts, own) => (facts.library === undefined ? undefined : librarySaying(facts.library, own)),
  (facts) => loadSaying(facts, 'its'),
  (facts) => (facts.request === undefined ? undefined : `reads the request (\`${facts.request}\`)`),
  (facts) => {
    return facts.query === undefined
      ? undefined
      : `reads the request's query (\`${facts.query}\`), which the server renders it with too`;
  },
];

/**
 * What a server operation the code may call as it runs says of whose code calls it
 * (`Facts.called`): the operation, and what its module holds, as that fact's own saying says it —
 * of a guard, which the authority runs of no render and hands no form, in its own words. What the
 * operation's module, or one it reaches, runs as it loads is said of the caller, whose evaluation
 * the call puts after it, with what that code's own reason says to do (`loadSaying`).
 */
function callSaying(facts: Facts): string | undefined {
  if (facts.called === undefined) {
    return undefined;
  }
  const { facts: past, guard, module, operation } = facts.called;
  const named =
    operation === '*'
      ? `a server operation of \`${module}\``
      : `the server operation \`${operation}\` of \`${module}\``;
  const calls =
    guard === true
      ? `may call ${named} as the authority runs it`
      : `may call ${named} as it renders`;
  // What the operation's module keeps is said of what is there alone: the call says what to change.
  const said = sayingOf(past);
  const { kept } = past;
  const held =
    (kept !== undefined && said === keptSaying(kept) ? keptPast(kept, module) : said) ??
    'holds what one document for every visitor cannot';
  const loaded = loadSaying(past, 'that');
  if (loaded !== undefined && held === loadSaying(past, 'its')) {
    return `${calls}, and so ${loaded}`;
  }
  return guard === true
    ? `${calls}, which ${held}: move what the guard reads into a module of its own`
    : `${calls}, which ${held}: hand the operation to a form, and move what a render reads into a module of its own`;
}

/** Each saying in its order, a call's last: of facts no code of the party's own holds. */
const SAID: readonly Saying[] = [...SAYINGS, callSaying];

/** One whose code is judged: what it reaches, and how a reason names it. */
interface Party {
  readonly facts: Facts;
  readonly name: string;
  /** The party's own file, by its real path, where it has one. */
  readonly file?: string;
}

/**
 * What the first of `sayings`, `SAID` unless given, says of any of `parties`, with the first of them
 * it says it of: each saying in its order, of each party in theirs.
 */
export function saidOf(parties: readonly Party[], sayings = SAID): string | undefined {
  for (const saying of sayings) {
    for (const party of parties) {
      const said = saying(party.facts, party.file);
      if (said !== undefined) {
        return `${party.name} ${said}`;
      }
    }
  }
  return undefined;
}

/** A component as a party of a judgement: its facts, its own file by its real path, its name. */
function partyOf(compiled: CompiledComponent, judging: Judging): Party {
  return {
    facts: componentFacts(compiled, judging),
    file: realpathSync(compiled.component.sourceFile.fileName),
    name: `\`${compiled.component.id}\``,
  };
}

/** What the first of `facts` says, in the order of `SAID`. */
function sayingOf(facts: Facts, own?: string): string | undefined {
  for (const saying of SAID) {
    const said = saying(facts, own);
    if (said !== undefined) {
      return said;
    }
  }
  return undefined;
}

/** What a component holds that the page writes, or renders of the page's state. */
export function clientReason(compiled: CompiledComponent): string | undefined {
  const [written] = compiled.writable;
  if (written !== undefined) {
    return `holds a state the page writes (\`${written}\`)`;
  }
  return compiled.sides.sites.length > 0
    ? 'renders a dynamic site of a state of the page'
    : undefined;
}

/**
 * What renders around the page, or the page itself, that reads what one document for every visitor
 * cannot hold — the session's identity, an input nothing tracks, what a function keeps between
 * calls, a library, the request: its name, and what it reads. The authority runs none of them, so
 * nothing at run time stands behind this.
 */
export function aroundReason(around: RouteAround, judging: Judging): string | undefined {
  for (const file of aroundFiles(around)) {
    const name = `\`${judging.modules.nameOf(file)}\``;
    const source = realpathSync(file);
    const said = sayingOf(judging.reach.renderedFacts(source), source);
    if (said !== undefined) {
      return `${name} ${said}`;
    }
    if (readsSearchParams(judging.modules.parse(source, false).sourceFile)) {
      return `${name} reads \`searchParams\``;
    }
  }
  return around.page.beside === undefined
    ? undefined
    : `the page runs \`${around.page.beside}\` beside its root`;
}

/** The wrappers, page and access fallback elements the route serializes in its document. */
function aroundFiles(around: RouteAround): readonly string[] {
  return [...around.wrappers.map((wrapper) => wrapper.file), around.page.file, ...around.fallbacks];
}

/**
 * The reactive components what renders around the page, or the page itself, renders beside the
 * route's root (`renderedComponents`), each with the first of those files that renders it.
 */
export function besideRoot(around: RouteAround, judging: Judging): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const file of aroundFiles(around)) {
    const rendered = judging.reach.renderedComponents([realpathSync(file)]);
    for (const id of rendered) {
      if (id !== around.root && !found.has(id)) {
        found.set(id, file);
      }
    }
  }
  return found;
}

/**
 * Why a component rendered beside the route's root keeps the route from being shared, whatever it
 * reads: the authority renders it as any root of no route of its own, for the request's session
 * alone, and so leaves it empty in the render a document every visitor is answered with is made of,
 * which no session asks for.
 */
export function besideReason(
  beside: ReadonlyMap<string, string>,
  judging: Judging,
): string | undefined {
  const [first] = beside;
  if (first === undefined) {
    return undefined;
  }
  const [id, file] = first;
  return `\`${judging.modules.nameOf(file)}\` renders \`${id}\` beside the route's root: a component the authority renders for a session alone`;
}

/**
 * A guard's facts, with the first operation its code, or a module it reaches, may call as the
 * authority runs it (`Reach.calledBy`): of the imports the guard reads at run time, as its own
 * facts are read of them. Its own calls are read of the guard's statements alone: what the
 * middleware's other statements call, the host runs for each request, and brings nothing to what
 * the authority runs. (An operation's import cannot be read there — a statement before `next` that
 * reads one is the guard's by that read, and one after `next` is refused, `AUTHORITY_ONLY` of
 * `middleware-parts.ts` — but a module loaded by `require` can.)
 */
function guardWithCalls(each: JudgedMiddleware, judging: Judging): Facts {
  const { guard, names } = each.split;
  if (guard === undefined) {
    return each.facts;
  }
  const bindings = [...names.imports.values()].filter((binding) =>
    guard.values.has(binding.name.text),
  );
  const called = judging.reach.calledBy(realpathSync(each.split.file), bindings, {
    nodes: guard.statements,
    sourceFile: names.sourceFile,
  });
  return called === undefined ? each.facts : { ...each.facts, called: { ...called, guard: true } };
}

/**
 * Whether the route around `around` may be shared, and why not where it may not: of its root, and
 * of each reactive component what renders around it renders beside the root (`besideRoot`), judged
 * as the root's tree is, each once, the root's first — and, whatever such a component reads, not
 * shared where there is one (`besideReason`).
 */
export function judgeRoute(around: RouteAround, judging: Judging): Judgement {
  const beside = besideRoot(around, judging);
  const tree = treeOf([around.root, ...beside.keys()], judging.components);
  const parties = [
    ...tree.map((compiled) => partyOf(compiled, judging)),
    ...around.chain.map((each) => {
      return {
        facts: guardWithCalls(each, judging),
        file: realpathSync(each.split.file),
        name: `the guard of \`${each.split.fileName}\``,
      };
    }),
  ];
  const reached = saidOf(parties);
  if (reached !== undefined) {
    return { reason: reached, shared: false };
  }
  for (const compiled of tree) {
    const said = clientReason(compiled);
    if (said !== undefined) {
      return { reason: `\`${compiled.component.id}\` ${said}`, shared: false };
    }
  }
  // What another module writes of what the route reads, last: a write of the route's own is said
  // as its own (`kept`).
  const reason =
    aroundReason(around, judging) ??
    besideReason(beside, judging) ??
    writtenReason(tree, around, judging);
  return reason === undefined ? { shared: true } : { reason, shared: false };
}

/**
 * Why not, where what the route's tree, wrappers, page or guards reach holds a name a module of the
 * application's writes between calls (`Reach.writtenIn`) — another route's code among them: what one
 * request leaves there, the document every visitor is answered with would carry. And, where none
 * does, a name a module they do not import writes as it loads (`Reach.loadWrittenIn`), which is
 * there or not as Next.js renders the route, by which routes were asked for first.
 */
export function writtenReason(
  tree: readonly CompiledComponent[],
  around: RouteAround,
  judging: Judging,
): string | undefined {
  const files = [
    ...tree.map((compiled) => compiled.component.sourceFile.fileName),
    ...aroundFiles(around),
    ...around.chain.map((each) => each.split.file),
  ].map((file) => realpathSync(file));
  const written = judging.reach.writtenIn(files, judging.roots);
  if (written === undefined) {
    return loadedReason(judging.reach.loadWrittenIn(files, judging.roots), judging.modules);
  }
  const { modules } = judging;
  if (written.global !== undefined) {
    return `reads \`${written.global}\`, which \`${modules.nameOf(written.writer)}\` may write between calls`;
  }
  const nameOf = (file: string): string => modules.nameOf(file);
  const said = possibleSaying(written, nameOf) ?? handedSaying('reads', written, nameOf);
  if (said !== undefined) {
    return said;
  }
  return `reads \`${written.name}\` of \`${modules.nameOf(written.holder)}\`, which \`${modules.nameOf(written.writer)}\` writes between calls: what one request leaves there, another's reads`;
}

/** What each component's code reaches as a shared child's, of each judging, as found once. */
const CHILD_FACTS = new WeakMap<Judging, Map<string, ChildFacts>>();

/**
 * What `compiled`'s code reaches as a shared child's (`Reach.childFacts`), found once a judging:
 * a shell's tree asks it of the components a shared child's judgement asked it of already.
 */
function childFactsOf(compiled: CompiledComponent, judging: Judging): ChildFacts {
  const known = CHILD_FACTS.get(judging) ?? new Map<string, ChildFacts>();
  CHILD_FACTS.set(judging, known);
  const { id } = compiled.component;
  const kept = known.get(id);
  if (kept !== undefined) {
    return kept;
  }
  const { rendered, server } = bindingsOf(compiled);
  const facts = judging.reach.childFacts(server, rendered, judging.roots, judging.shell === true);
  known.set(id, facts);
  return facts;
}

/**
 * A shared child has no client part, even one with just an effect or a ref. It also cannot
 * receive nodes that its parent renders for the current session.
 */
function childReason(compiled: CompiledComponent): string | undefined {
  const { component } = compiled;
  if (component.render !== undefined) {
    return component.states.length === 0 && component.native.size === 0
      ? 'has a client part, which a shared child cannot contain'
      : 'holds a state, whose value each session’s frame carries';
  }
  const node = component.props.find((prop) => prop.node);
  return node === undefined
    ? undefined
    : `is handed nodes (\`${node.name}\`), which its parent renders for its own session`;
}

/**
 * What of a component's code a shared child's one rendering for every viewer cannot hold, which a
 * judgement of the child alone finds where a route's found it of the whole tree around
 * (`Reach.childFacts`): a module's state — what renders for another viewer anywhere, a layout, a
 * component of no shared child, may write it — or what a module its server part runs keeps between
 * calls, an operation's a helper calls among them; and, of what the component renders by
 * reference, which the host renders inside the child's cached component (`'use cache'`), what reads
 * the session's identity or the request, which Next.js refuses there, and a reactive component a
 * module hands it, which the host renders as a root, for the request's session.
 */
export function reachedReason(compiled: CompiledComponent, judging: Judging): string | undefined {
  const { cached, kept, root, state } = childFactsOf(compiled, judging);
  const { modules } = judging;
  if (state !== undefined) {
    return `reaches \`${state.name}\` of \`${modules.nameOf(state.file)}\`, a module's state that what runs for another viewer may change`;
  }
  // A name no module's state as it stands — a function, a class — that another module writes.
  const written = judging.reach.writtenIn([compiled.component.sourceFile.fileName], judging.roots);
  if (written !== undefined) {
    if (written.global !== undefined) {
      return `reads \`${written.global}\`, which \`${modules.nameOf(written.writer)}\` may write between calls`;
    }
    const nameOf = (file: string): string => modules.nameOf(file);
    const said = possibleSaying(written, nameOf) ?? handedSaying('reaches', written, nameOf);
    if (said !== undefined) {
      return said;
    }
    return `reaches \`${written.name}\` of \`${modules.nameOf(written.holder)}\`, which \`${modules.nameOf(written.writer)}\` writes between calls: what runs for one viewer leaves there what another's reads`;
  }
  // Or that a function of the module that holds it writes, which the component's own facts do not
  // reach where the module is one the server part's helpers call alone: an operation's.
  if (kept !== undefined) {
    return keptReached(kept, modules.nameOf(kept.file));
  }
  if (cached.identity !== undefined) {
    return `renders what reads the session's identity (\`${cached.identity}\`)`;
  }
  if (cached.request !== undefined) {
    return `renders what reads the request (\`${cached.request}\`)`;
  }
  return root === undefined
    ? undefined
    : `renders \`${root}\` through a module, a root the host renders for the request's session`;
}

/**
 * What of a component's code a shell's one rendering for every visitor cannot hold besides
 * (`reachedReason`): a name a module it reaches holds a value by though it is no state as it stands
 * (`ChildFacts.held`) — a function the module writes a member of, or types members of — which code
 * it is handed to may write for one visitor, the shell's root among it, though the compile follows
 * no write of it.
 */
export function heldReason(compiled: CompiledComponent, judging: Judging): string | undefined {
  const { held } = childFactsOf(compiled, judging);
  return held === undefined
    ? undefined
    : `reaches \`${held.name}\` of \`${judging.modules.nameOf(held.file)}\`, which holds a value the module writes into or types members of, which code it is handed to may change for one visitor and another's read`;
}

/**
 * Whether every viewer's rendering of the component `id` is alike for its props — a shared child,
 * which the authority renders once for every viewer and every root that renders it — and why not
 * where it is not: judged as a route's tree is, of the component and every component it renders,
 * each once (`componentFacts`), and of what none of them may hold (`childReason`, `reachedReason`,
 * each once, in `reasons`); an operation one of them may call is said last (`callSaying`), after what
 * the child reaches of its module's state. What it reads of the database is no reason: the
 * authority tracks it, and renders the child anew when it changes.
 */
function judgeChild(
  id: string,
  judging: Judging,
  reasons: Map<string, string | undefined>,
): ChildJudgement {
  const tree = treeOf([id], judging.components);
  const parties = tree.map((compiled) => partyOf(compiled, judging));
  const reached = saidOf(parties, SAYINGS);
  if (reached !== undefined) {
    return { reason: reached, shareable: false };
  }
  for (const compiled of tree) {
    const own = compiled.component.id;
    if (!reasons.has(own)) {
      reasons.set(own, childReason(compiled) ?? reachedReason(compiled, judging));
    }
    const said = reasons.get(own);
    if (said !== undefined) {
      return { reason: `\`${own}\` ${said}`, shareable: false };
    }
  }
  // A call's reason last, after what the child reaches of a module's state by the call.
  for (const compiled of tree) {
    const said = callSaying(componentFacts(compiled, judging));
    if (said !== undefined) {
      return { reason: `\`${compiled.component.id}\` ${said}`, shareable: false };
    }
  }
  return { shareable: true };
}

/**
 * Each component's judgement as a shared child (`judgeChild`), by id: of the modules the compile
 * reads, and every file of the application's the authority or Next.js runs (`roots`), where what a
 * child reads may be written for a viewer.
 */
export function childJudgements(
  components: readonly CompiledComponent[],
  {
    judged = new Map(),
    modules,
    reach,
    roots,
  }: Partial<Pick<Judging, 'judged'>> & Pick<Judging, 'modules' | 'reach' | 'roots'>,
): ReadonlyMap<string, ChildJudgement> {
  const judging: Judging = {
    components: new Map(components.map((each) => [each.component.id, each])),
    judged,
    modules,
    reach,
    roots,
  };
  const reasons = new Map<string, string | undefined>();
  return new Map(
    components.map((each) => [each.component.id, judgeChild(each.component.id, judging, reasons)]),
  );
}
