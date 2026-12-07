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
  isTypeNode,
  isTypeParameterDeclaration,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import type { CompiledComponent } from './emit-app.ts';
import type { ImportBinding } from './imports.ts';
import type { ChildJudgement } from './manifest.ts';
import type { MiddlewareSplit } from './middleware.ts';
import type { Modules } from './modules.ts';
import { type Facts, mergedFacts, type Reach } from './reach.ts';
import type { WrapperFile } from './route-scan.ts';

/**
 * Whether a route's document may be one artifact every visitor is answered with — judged of its
 * code, conservatively, before anything runs: its root and every component the root renders, the
 * guards of the route middleware around it, the page and what renders around it in its document,
 * and every reactive component those render, judged as the root's are. It may not where any of
 * them reads the session's identity, an input nothing tracks
 * (the clock, randomness, the network), a library, or the request, or keeps what a function of its
 * writes between calls, or where a component holds a state the page writes, or renders of a page's
 * state. Where it may not, why, in a few words: the route is rendered for each request, as before.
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
 * server renders them too, outside the code of the browser alone (`browserFacts`).
 */
function componentFacts(compiled: CompiledComponent, judging: Judging): Facts {
  const known = judging.judged.get(compiled.component.id);
  if (known !== undefined) {
    return known;
  }
  const { component } = compiled;
  const { rendered, server: bound } = bindingsOf(compiled);
  const server = [...component.server, ...component.states.map((state) => state.statement)];
  const browser = [
    ...component.constants,
    ...(component.returned === undefined ? [] : [component.returned]),
  ];
  const untracked = judging.reach.untrackedIn(server) ?? judging.reach.untrackedIn(browser, true);
  const kept = judging.reach.keptIn(server) ?? judging.reach.keptIn(browser, true);
  const reached = mergedFacts(
    judging.reach.bindingFacts(bound),
    judging.reach.browserFacts(rendered),
  );
  const facts = mergedFacts(reached, {
    ...(untracked !== undefined && { untracked }),
    ...(kept !== undefined && { kept }),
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

/** What one of the facts says of whose code it is found in. */
type Saying = (facts: Facts) => string | undefined;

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
    if (facts.untracked === undefined) return;
    if (facts.untracked === 'possible multipart boundary')
      return 'may make a Request or Response with a random multipart boundary';
    if (facts.untracked === 'possible Promise batch event timestamp')
      return 'may read an event timestamp from an unresolved Promise batch fulfillment';
    if (facts.untracked === 'possible imported Event.timeStamp')
      return 'may read an imported Event.timeStamp whose getter could not be verified';
    return `reads \`${facts.untracked}\`, an input nothing tracks`;
  },
  (facts) => {
    return facts.kept === undefined
      ? undefined
      : `keeps what a function of its writes between calls, \`${facts.kept}\``;
  },
  (facts) => (facts.library === undefined ? undefined : `reads the library \`${facts.library}\``),
  (facts) => (facts.request === undefined ? undefined : `reads the request (\`${facts.request}\`)`),
  (facts) => {
    return facts.query === undefined
      ? undefined
      : `reads the request's query (\`${facts.query}\`), which the server renders it with too`;
  },
];

/** What the first of `facts` says, in the order of `SAYINGS`. */
function sayingOf(facts: Facts): string | undefined {
  for (const saying of SAYINGS) {
    const said = saying(facts);
    if (said !== undefined) {
      return said;
    }
  }
  return undefined;
}

/** What a component holds that the page writes, or renders of the page's state. */
function clientReason(compiled: CompiledComponent): string | undefined {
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
function aroundReason(around: RouteAround, judging: Judging): string | undefined {
  for (const file of aroundFiles(around)) {
    const name = `\`${judging.modules.nameOf(file)}\``;
    const source = realpathSync(file);
    const said = sayingOf(judging.reach.renderedFacts(source));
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
function besideRoot(around: RouteAround, judging: Judging): ReadonlyMap<string, string> {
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
function besideReason(beside: ReadonlyMap<string, string>, judging: Judging): string | undefined {
  const [first] = beside;
  if (first === undefined) {
    return undefined;
  }
  const [id, file] = first;
  return `\`${judging.modules.nameOf(file)}\` renders \`${id}\` beside the route's root: a component the authority renders for a session alone`;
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
    ...tree.map((compiled) => {
      return {
        facts: componentFacts(compiled, judging),
        name: `\`${compiled.component.id}\``,
      };
    }),
    ...around.chain.map((each) => {
      return {
        facts: each.facts,
        name: `the guard of \`${each.split.fileName}\``,
      };
    }),
  ];
  for (const saying of SAYINGS) {
    for (const party of parties) {
      const said = saying(party.facts);
      if (said !== undefined) {
        return { reason: `${party.name} ${said}`, shared: false };
      }
    }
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
 * request leaves there, the document every visitor is answered with would carry.
 */
function writtenReason(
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
    return undefined;
  }
  const { modules } = judging;
  if (written.global !== undefined) {
    return `reads \`${written.global}\`, which \`${modules.nameOf(written.writer)}\` may write between calls`;
  }
  if (written.possible === true) {
    return `may read state changed by a method: its constructor factory could not be fully resolved`;
  }
  return `reads \`${written.name}\` of \`${modules.nameOf(written.holder)}\`, which \`${modules.nameOf(written.writer)}\` writes between calls: what one request leaves there, another's reads`;
}

/**
 * What a component holds that one rendering for every viewer cannot: a state, whose value each
 * session's frame carries and whose setter binds a session's; or nodes it is handed, which the
 * element that renders it renders for its own session.
 */
function childReason(compiled: CompiledComponent): string | undefined {
  const { component } = compiled;
  if (component.returned !== undefined) {
    return 'holds a state, whose value each session’s frame carries';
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
function reachedReason(compiled: CompiledComponent, judging: Judging): string | undefined {
  const { rendered, server } = bindingsOf(compiled);
  const { cached, kept, root, state } = judging.reach.childFacts(server, rendered);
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
    if (written.possible === true) {
      return `may reach state changed by a method: its constructor factory could not be fully resolved`;
    }
    return `reaches \`${written.name}\` of \`${modules.nameOf(written.holder)}\`, which \`${modules.nameOf(written.writer)}\` writes between calls: what runs for one viewer leaves there what another's reads`;
  }
  // Or that a function of the module that holds it writes, which the component's own facts do not
  // reach where the module is one the server part's helpers call alone: an operation's.
  if (kept !== undefined) {
    return `reaches \`${kept.name}\` of \`${modules.nameOf(kept.file)}\`, which a function of its writes between calls: what runs for one viewer leaves there what another's reads`;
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
 * Whether every viewer's rendering of the component `id` is alike for its props — a shared child,
 * which the authority renders once for every viewer and every root that renders it — and why not
 * where it is not: judged as a route's tree is, of the component and every component it renders,
 * each once (`componentFacts`), and of what none of them may hold (`childReason`, `reachedReason`,
 * each once, in `reasons`). What it reads of the database is no reason: the authority tracks it,
 * and renders the child anew when it changes.
 */
function judgeChild(
  id: string,
  judging: Judging,
  reasons: Map<string, string | undefined>,
): ChildJudgement {
  const tree = treeOf([id], judging.components);
  for (const saying of SAYINGS) {
    for (const compiled of tree) {
      const said = saying(componentFacts(compiled, judging));
      if (said !== undefined) {
        return { reason: `\`${compiled.component.id}\` ${said}`, shareable: false };
      }
    }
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
