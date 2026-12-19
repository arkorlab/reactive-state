import {
  type ComponentType,
  createElement,
  type ElementType,
  Fragment,
  type ReactNode,
} from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';

import type {
  ClientPart,
  Json,
  PartsAnswer,
  Rendered,
  RenderedAction,
  RenderedClient,
  RenderedDeferred,
  RenderedElement,
  RenderedFragment,
  RenderedItem,
  RenderedModule,
  RenderedProp,
  RenderedShared,
  RenderedSite,
  Result,
} from '../program.ts';
import { PartFrame, ShellHole } from '../react/part-frame.tsx';
import { SharedFrame } from '../react/shared-frame.tsx';
import type { ClientPartProps } from '../react/state.ts';
import type { SessionSource } from './authority.ts';
import { DeferredPart } from './deferred-part.ts';
import { ownPart } from './own-parts.ts';
import { keepSharedTree, keptSharedTree } from './shared-children.ts';

/**
 * Turns the tree the authority rendered (`Rendered`) into React elements, with the import map a
 * compile writes (`<out>/elements.ts`): a module's export by `"<specifier>#<export>"`, a compiled
 * Client Component by its component's id, and a `'use server'` module's Server Function by
 * `"<module id>#<name>"`. Generic: nothing here knows one application's components from another's.
 * Keys are kept where the authority kept them, so React keeps what each element holds — a list's
 * rows by their ids — when the tree is rendered again, by the route or for another view; and what a
 * `<Suspense>` holds is framed alike whether the authority deferred it or not (`partOf`).
 */

/** What a compile's `<out>/elements.ts` exports: what the authority's tree names, by name. */
export interface Elements {
  /** The compile's build, which the authority renders the tree for. */
  readonly build: string;
  readonly modules: Readonly<Record<string, ElementType>>;
  readonly clients: Readonly<Record<string, ComponentType<ClientPartProps>>>;
  /** Clients which accept the state map while the same reference is registered in `clients`. */
  readonly stateClients?: Readonly<
    Record<
      string,
      ComponentType<ClientPartProps | { readonly states: ClientPartProps['part']['states'] }>
    >
  >;
  /** Clients which accept both maps while the same reference is registered in `clients`. */
  readonly propsStateClients?: Readonly<
    Record<
      string,
      ComponentType<ClientPartProps | Pick<ClientPartProps['part'], 'props' | 'states'>>
    >
  >;
  readonly actions: Readonly<Record<string, (...args: never[]) => unknown>>;
  /**
   * The compile's cached component of a shared child (`<out>/shared-child.tsx`), which a root's
   * entry hands in beside them: what renders a shared child's rendering once for every request, by
   * the child and the rendering's digest. Without it, a shared child's tree is rendered where it
   * stands, as any.
   */
  readonly sharedChild?: ComponentType<{ readonly child: string; readonly digest: string }>;
  /**
   * The compile's cached component of a shell (`<out>/shell-outer.tsx`), which a shell route's root
   * entry hands in beside them: what renders a shell's generation once, for its capture, and answers
   * its resumes from the state the capture kept (`shell-root.ts`).
   */
  readonly shellOuter?: ComponentType<ShellOuterProps>;
  /**
   * How the application reads its own signed-in session, where it signs its users in itself
   * (`SessionSource`): the compile's re-export of the application's (`<out>/request-session.ts`).
   * Without it, a session is the demo's the cookie names.
   */
  readonly session?: SessionSource;
}

/** The props of a shell's cached component (`Elements['shellOuter']`). */
export interface ShellOuterProps {
  /** The view the shell is of: its key. */
  readonly shell: string;
  /**
   * The view's access epoch: of the cache's key with the view and the generation, as a view let go
   * of and taken in again numbers its generations from the start, in an epoch of its own.
   */
  readonly epoch: number;
  /**
   * The capture the shell was rendered in: of the cache's key with the rest, so that a capture is
   * answered by no rendering another one kept, and a resume by its own capture's.
   */
  readonly capture: string;
  readonly generation: number;
  readonly build: string;
  /** The route the root is rendered for, and the props the page renders it with. */
  readonly route: string;
  readonly props: Readonly<Record<string, Json>>;
  /**
   * Each part the shell left to come, by its name: what renders it, passed through the cached
   * component and never part of its cache's key, as a slot of React's is.
   */
  readonly holes: Readonly<Record<string, ReactNode>>;
  /**
   * What completes the shell's frame in the visitor's, whether or not the page shows a hole
   * (`LiveRootProps['completion']`): passed through as the holes are.
   */
  readonly completion: ReactNode;
}

/**
 * Where a render's deferred parts come from (`RenderedDeferred`): the authority's answer for them,
 * which comes after the render's on the same call (`RenderResult.parts`).
 */
export interface DeferredParts {
  readonly answer: Promise<Result<PartsAnswer>>;
}

/**
 * What a tree is rendered with: the compile's elements, and — for a render that deferred parts —
 * where they come from, and the fallback of the `<Suspense>` a part stands directly inside.
 */
interface Rendering extends Elements {
  readonly parts?: DeferredParts | undefined;
  /** Of a shell's tree: what renders each part it left to come, by its name, in the part's place. */
  readonly holes?: Readonly<Record<string, ReactNode>> | undefined;
  readonly fallback?: ReactNode;
  readonly fallbackParts?: string[];
}

type Node =
  | RenderedClient
  | RenderedDeferred
  | RenderedElement
  | RenderedFragment
  | RenderedModule
  | RenderedShared;

/** What a node of the tree is, as `kind` says. */
const NODE_KINDS: ReadonlySet<unknown> = new Set([
  'client',
  'deferred',
  'element',
  'fragment',
  'module',
  'shared',
]);

function isNode(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    NODE_KINDS.has((value as { readonly kind?: unknown }).kind)
  );
}

function isAction(value: unknown): value is RenderedAction {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { bound, kind, module, name } = value as Partial<Record<string, unknown>>;
  return (
    kind === 'action' &&
    typeof module === 'string' &&
    typeof name === 'string' &&
    Array.isArray(bound)
  );
}

/** The entry `name` of an import map, which a compile wrote for every name its tree may hold. */
function lookup<T>(table: Readonly<Record<string, T>>, name: string, what: string): T {
  if (!Object.hasOwn(table, name)) {
    throw new Error(
      `The compile's elements have no ${what} ${name}, which the authority rendered: compile the application again.`,
    );
  }
  return table[name] as T;
}

/** An action's Server Function, bound to the arguments the component bound it to. */
function actionOf(action: RenderedAction, elements: Elements): unknown {
  /** A Server Function, as `Function.prototype.bind` binds it — React's own `bind`, on its stub. */
  type Bindable = (...args: unknown[]) => unknown;

  const stub = lookup(elements.actions, `${action.module}#${action.name}`, 'action') as Bindable;
  return action.bound.length === 0 ? stub : stub.bind(null, ...action.bound);
}

/**
 * A prop's value: JSON as it is, a rendered element as one, an action as its Server Function. Of a
 * prop the authority named (`nested`: an action stands in an object or an array of it) the walk goes
 * into both, copying each only where something in it changed; any other prop is handed on as it is.
 *
 * @returns What the prop is rendered with.
 */
function propValue(value: RenderedProp, elements: Rendering, nested = false): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return nested
      ? changing(value, elements)
      : value.map((item: RenderedProp) => propValue(item, elements));
  }
  if (isAction(value)) {
    return actionOf(value, elements);
  }
  if (isNode(value)) {
    return toNode(value, elements);
  }
  return nested ? fieldsValue(value as Readonly<Record<string, unknown>>, elements) : value;
}

/** A list's items, each as `propValue` has it of a nested prop: the list itself where none changes. */
function changing(value: readonly RenderedProp[], elements: Rendering): unknown {
  let copy: unknown[] | undefined;
  for (const [index, item] of value.entries()) {
    const handed = propValue(item, elements, true);
    if (copy === undefined && handed !== item) {
      copy = value.slice(0, index);
    }
    copy?.push(handed);
  }
  return copy ?? value;
}

/** An object's fields, each as `propValue` has it of a nested prop: the object itself where none changes. */
function fieldsValue(value: Readonly<Record<string, unknown>>, elements: Rendering): unknown {
  let copy: Record<string, unknown> | undefined;
  for (const [name, field] of Object.entries(value)) {
    const handed = propValue(field as RenderedProp, elements, true);
    if (copy === undefined && handed !== field) {
      copy = {};
      for (const [before, kept] of Object.entries(value)) {
        if (before === name) {
          break;
        }
        own(copy, before, kept);
      }
    }
    if (copy !== undefined) {
      own(copy, name, handed);
    }
  }
  return copy ?? value;
}

/** Makes `name` a property of `target`'s own, though it be `__proto__`, which an assignment sets. */
function own(target: Record<string, unknown>, name: string, value: unknown): void {
  Object.defineProperty(target, name, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

/** An element's props; `children` and the key are its own, never a prop's. */
function propsOf(
  rendered: RenderedElement | RenderedModule,
  elements: Rendering,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(rendered.props)) {
    if (name !== 'children' && name !== 'key') {
      own(props, name, propValue(value, elements, rendered.nested?.includes(name) === true));
    }
  }
  return props;
}

/**
 * An element of `type`, as JSX makes one: `props` are its props as they are, its children among
 * them, where `createElement` would copy them by assignment — and make a `__proto__` among them the
 * copy's prototype.
 */
function elementOf(
  type: ElementType,
  props: Record<string, unknown>,
  key: string | null,
  children: readonly ReactNode[] = [],
): ReactNode {
  if (children.length > 0) {
    own(props, 'children', children.length === 1 ? children[0] : children);
  }
  // More than one child is the element's own list, written in it, as `createElement`'s arguments
  // are: what a list a child is holds is keyed, and these need no key.
  const make = children.length > 1 ? jsxs : jsx;
  return key === null ? make(type, props) : make(type, props, key);
}

/** A shared child's place: its rendering, and the compile's cached component it renders through. */
interface SharedPlaceProps {
  readonly rendered: RenderedShared;
  readonly cached: NonNullable<Elements['sharedChild']>;
}

/**
 * A shared child's place, as the render reaches it: the child's tree kept for the cached
 * component's run (`keepSharedTree`) only now — after whatever the components above the place
 * awaited, which the authority's deadline does not bound — and the cached component at once, handed
 * the child and the rendering's digest alone, which Next.js's cache keeps its rendering by. Its run
 * follows as soon as the cache answers that it holds none. Until the render reaches it, the element
 * holds the tree, and lets go of it with the render, finished or given up.
 */
function SharedPlace({ cached, rendered }: SharedPlaceProps): ReactNode {
  const { child, digest, tree } = rendered;
  keepSharedTree(child, digest, tree);
  return createElement(cached, { child, digest });
}

/**
 * A shared child: its rendering's cached rendering, where the compile handed its cached component
 * in — through its place, which keeps the tree for the one run that renders it as the render
 * reaches it — or its tree, rendered where it stands.
 */
function sharedOf(rendered: RenderedShared, elements: Rendering): ReactNode {
  const cached = elements.sharedChild;
  if (cached === undefined) {
    return elementOf(Fragment, {}, rendered.key, [renderTree(rendered.tree, elements)]);
  }
  return elementOf(SharedPlace, { cached, rendered }, rendered.key);
}

function childrenOf(
  rendered: Node & { readonly children: readonly Rendered[] },
  elements: Rendering,
): ReactNode[] {
  return rendered.children.map((child) => renderTree(child, elements));
}

/** An item of a list site, its content rendered, beside its key and the item. */
function itemOf(
  { content, item, key }: RenderedItem,
  elements: Rendering,
): RenderedItem<ReactNode> {
  return { content: renderTree(content, elements), item, key };
}

/** A site's content rendered — a list's, each item's — or its refusal, beside its inputs. */
function siteOf(site: RenderedSite, elements: Rendering): RenderedSite<ReactNode> {
  const { inputs } = site;
  if (site.refused !== undefined) {
    return { inputs, refused: site.refused };
  }
  if (site.items === undefined) {
    return { content: renderTree(site.content, elements), inputs };
  }
  return { inputs, items: site.items.map((each) => itemOf(each, elements)) };
}

/**
 * A part's dynamic sites: each one's content rendered — a list's, each item's, beside its key and
 * the item — beside the inputs it was rendered for.
 */
function sitesOf(
  sites: Readonly<Record<string, RenderedSite>>,
  elements: Rendering,
): Record<string, RenderedSite<ReactNode>> {
  const rendered: Record<string, unknown> = {};
  for (const [id, site] of Object.entries(sites)) {
    own(rendered, id, siteOf(site, elements));
  }
  return rendered as Record<string, RenderedSite<ReactNode>>;
}

/**
 * A compiled Client Component, given its part: its slots rendered, and — for a part with dynamic
 * sites — its instance, which the page's view names it by, and each site's content rendered beside
 * the inputs it was rendered for.
 */
function clientOf(rendered: RenderedClient, elements: Rendering): ReactNode {
  const Client = lookup(elements.clients, rendered.component, 'client component');
  const { stateClients } = elements;
  if (
    stateClients !== undefined &&
    Object.hasOwn(stateClients, rendered.component) &&
    Object.is(stateClients[rendered.component], Client)
  ) {
    return elementOf(Client, { states: rendered.part.states }, rendered.key);
  }
  const { propsStateClients } = elements;
  if (
    propsStateClients !== undefined &&
    Object.hasOwn(propsStateClients, rendered.component) &&
    Object.is(propsStateClients[rendered.component], Client)
  ) {
    const { props, states } = rendered.part;
    return elementOf(Client, { props, states }, rendered.key);
  }
  const { instance, props, reads, sites, slots, states } = rendered.part;
  const part: ClientPart<ReactNode> = {
    ...(instance !== undefined && { instance }),
    props,
    ...(reads !== undefined && { reads }),
    ...(sites !== undefined && { sites: sitesOf(sites, elements) }),
    slots: Object.fromEntries(
      Object.entries(slots).map(([name, slot]) => [name, renderTree(slot, elements)]),
    ),
    states,
  };
  return elementOf(Client, { part }, rendered.key);
}

/** Whether `rendered` is React's `<Suspense>`, where the authority may defer what it holds. */
function isSuspense(rendered: RenderedModule): boolean {
  return rendered.module === 'react' && rendered.name === 'Suspense';
}

/**
 * What a module's children are rendered with: directly inside a `<Suspense>` of a render that
 * deferred parts — or of a shell, which left them to come — with the boundary's fallback, which a
 * part that does not come shows on.
 */
function insideOf(
  rendered: RenderedModule,
  props: Readonly<Record<string, unknown>>,
  elements: Rendering,
): Rendering {
  return (elements.parts !== undefined || elements.holes !== undefined) && isSuspense(rendered)
    ? { ...elements, fallback: props['fallback'] as ReactNode, fallbackParts: [] }
    : elements;
}

/**
 * A part the authority deferred: rendered once its answer comes — inside the frame it came with,
 * the whole render's — or the boundary's fallback, where the page is to render the root again.
 * Under the key its component was rendered with, which React's Flight gives what it renders.
 */
function deferredOf({ key, part }: RenderedDeferred, elements: Rendering): ReactNode {
  const { fallback, fallbackParts, holes, parts, ...rest } = elements;
  if (holes !== undefined) {
    // A shell's part: its hole, under the key its component was rendered with, with the boundary's
    // fallback where it is the boundary's first (`ShellHole`).
    const first = fallbackParts?.length === 0;
    fallbackParts?.push(part);
    const hole = Object.hasOwn(holes, part) ? [holes[part]] : [];
    return elementOf(ShellHole, { fallback: first ? fallback : null }, key, hole);
  }
  if (parts === undefined) {
    throw new Error(
      `The authority deferred a part (${part}) of a render that asked it to defer none.`,
    );
  }
  fallbackParts?.push(part);
  const render = (tree: Rendered): ReactNode => inPart(tree, rest);
  // In the place a shell's hole stands in (`ShellHole`), as every part is.
  return elementOf(ShellHole, { fallback: null }, key, [
    jsx(DeferredPart, { answer: parts.answer, fallback, fallbackParts, part, render }),
  ]);
}

/**
 * What a `<Suspense>` holds, directly or through lists and fragments, where the authority may defer
 * a component (`deferral.ts`): each component there inside a part's frame (`PartFrame`) — one the
 * authority deferred, once it comes, inside the frame it came with; one rendered with the rest,
 * inside one of no frame — in the place a shell's hole stands in (`ShellHole`), under the key the
 * component was rendered with. React finds the same element there whichever it is, a shell's part
 * among them, and keeps what the part holds of its own — a draft, a panel opened — as the root is
 * rendered again: for a view, which defers nothing, after a page's render that deferred it or a
 * shell's resume, or by the route, which may defer it again. What a component renders is a fragment
 * of its own, a client part or a shared child; text and nothing hold nothing to keep.
 */
function partOf(rendered: Rendered, elements: Rendering): ReactNode {
  let node: ReactNode;
  if (Array.isArray(rendered)) {
    node = rendered.map((item: Rendered) => partOf(item, elements));
  } else if (!isNode(rendered) || rendered.kind === 'element' || rendered.kind === 'module') {
    node = renderTree(rendered, elements);
  } else if (rendered.kind === 'deferred') {
    node = deferredOf(rendered, elements);
  } else {
    // A component of the session's own, but a shared child, every visitor's (`PartFrame`'s `own`).
    const framed = jsx(PartFrame, {
      children: inPart(rendered, elements),
      own: ownPart(rendered),
    });
    node = elementOf(ShellHole, { fallback: null }, rendered.key, [framed]);
  }
  return node;
}

/** What a part's frame holds: a fragment's children each where a part may stand again. */
function inPart(rendered: Rendered, elements: Rendering): ReactNode {
  return isNode(rendered) && rendered.kind === 'fragment'
    ? elementOf(
        Fragment,
        {},
        rendered.key,
        rendered.children.map((child) => partOf(child, elements)),
      )
    : renderTree(rendered, elements);
}

/**
 * One node of the tree, as React renders it.
 *
 * @returns The node's element: `clientOf` renders a client part as one too.
 */
function toNode(rendered: Node, elements: Rendering): ReactNode {
  switch (rendered.kind) {
    case 'client': {
      return clientOf(rendered, elements);
    }
    case 'element': {
      // A tag is any name React renders — a custom element's too, which `ElementType` does not list.
      const tag = rendered.type as ElementType;
      return elementOf(
        tag,
        propsOf(rendered, elements),
        rendered.key,
        childrenOf(rendered, elements),
      );
    }
    case 'fragment': {
      return elementOf(Fragment, {}, rendered.key, childrenOf(rendered, elements));
    }
    case 'shared': {
      return sharedOf(rendered, elements);
    }
    case 'module': {
      const type = lookup(elements.modules, `${rendered.module}#${rendered.name}`, 'module');
      const props = propsOf(rendered, elements);
      const inside = insideOf(rendered, props, elements);
      return elementOf(
        type,
        props,
        rendered.key,
        isSuspense(rendered)
          ? rendered.children.map((child) => partOf(child, inside))
          : childrenOf(rendered, inside),
      );
    }
    case 'deferred': {
      return deferredOf(rendered, elements);
    }
    default: {
      throw new TypeError(
        `The authority rendered a node of kind ${String((rendered as { readonly kind?: unknown }).kind)}, which no host renders.`,
      );
    }
  }
}

/**
 * The React elements of a tree the authority rendered. Text and numbers render as they are; `null`,
 * `true` and `false` render nothing; a list stays a list, whose elements keep their keys. A part the
 * render deferred is rendered once `parts` answers it, inside the `<Suspense>` it stands in.
 *
 * @returns The tree, as React renders it.
 */
export function renderTree(
  tree: Rendered,
  elements: Elements,
  parts?: DeferredParts,
  holes?: Readonly<Record<string, ReactNode>>,
): ReactNode {
  if (tree === null || typeof tree === 'boolean') {
    return null;
  }
  if (typeof tree === 'string' || typeof tree === 'number') {
    return tree;
  }
  // What the tree is rendered with, held on through its nodes: where its parts come from, the
  // fallback of the boundary a part stands in, or a shell's holes.
  const rendering: Rendering =
    parts === undefined && holes === undefined
      ? elements
      : {
          ...elements,
          ...(parts !== undefined && { parts }),
          ...(holes !== undefined && { holes }),
        };
  if (Array.isArray(tree)) {
    return tree.map((child: Rendered) => renderTree(child, rendering));
  }
  return toNode(tree as Node, rendering);
}

/**
 * The names of the parts a tree left to come (`RenderedDeferred`), each once, wherever `renderTree`
 * renders one: among its nodes' children, their props and a client part's slots — none inside a
 * shared child, which defers nothing.
 */
export function deferredPartsOf(tree: Rendered): ReadonlySet<string> {
  const names = new Set<string>();
  const queue: unknown[] = [tree];
  for (let at = queue.pop(); at !== undefined || queue.length > 0; at = queue.pop()) {
    if (Array.isArray(at)) {
      queue.push(...(at as unknown[]));
    } else if (isNode(at)) {
      switch (at.kind) {
        case 'deferred': {
          names.add(at.part);
          break;
        }
        case 'client': {
          queue.push(...Object.values(at.part.slots));
          break;
        }
        case 'element':
        case 'module': {
          queue.push(...Object.values(at.props), ...at.children);
          break;
        }
        case 'fragment': {
          queue.push(...at.children);
          break;
        }
        case 'shared': {
          break;
        }
      }
    }
  }
  return names;
}

/**
 * A part's tree, as a part a render deferred is rendered once it comes (`DeferredPart`): a fragment's
 * children each where a part may stand again.
 */
export function renderPart(tree: Rendered, elements: Elements): ReactNode {
  return inPart(tree, elements);
}

/**
 * The rendering `digest` of `child`, as the compile's cached component renders it once: its tree,
 * kept as the root's render that named it reached its place (`keptSharedTree`), in the compile's
 * elements, framed so that each time the child is rendered into HTML is counted.
 */
export function renderSharedChild(child: string, digest: string, elements: Elements): ReactNode {
  return createElement(SharedFrame, null, renderTree(keptSharedTree(child, digest), elements));
}
