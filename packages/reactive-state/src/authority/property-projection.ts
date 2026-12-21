import type {
  ComponentProgram,
  Json,
  PropertyPaths,
  RenderedClient,
  Rendered,
  RenderedProp,
  RenderedProps,
  RenderedModule,
  RenderResult,
} from '../program.ts';
import {
  type Branch,
  branchOf,
  picked,
  withFields,
  withItems,
} from '../runtime/property-selection.ts';
import { isSuspense } from './deferral.ts';

function consumersOf(registry: Readonly<Record<string, PropertyPaths>> | undefined) {
  const consumers = new Map<string, ReadonlyMap<string, Branch>>();
  if (registry === undefined) return consumers;
  for (const [name, props] of Object.entries(registry)) {
    consumers.set(
      name,
      new Map(Object.entries(props).map(([key, paths]) => [key, branchOf(paths)])),
    );
  }
  return consumers;
}

type Node = Exclude<Rendered, readonly Rendered[] | boolean | string | number | null>;

const NODE_KINDS = new Set(['client', 'deferred', 'element', 'fragment', 'module', 'shared']);

/** Reserved by the render protocol within module props; ordinary data resembling these nodes is refused there. */
function isNode(value: RenderedProp): value is Node {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  return typeof value.kind === 'string' && NODE_KINDS.has(value.kind);
}

/** Arrays in module props may contain elements, or actions, which the host resolves as React values. */
function holdsRendering(value: RenderedProp): boolean {
  if (Array.isArray(value)) {
    return (value as readonly RenderedProp[]).some((item) => holdsRendering(item));
  }
  return (
    isNode(value) ||
    (typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'action')
  );
}

interface Consumers {
  readonly modules: ReturnType<typeof consumersOf>;
  readonly clients: ReturnType<typeof consumersOf>;
}

/** The existing references of one result (including its deferred parts) remain shared on RPC and Flight. */
class Outgoing {
  readonly #read: Consumers;
  #deferred: Set<string> | undefined;
  readonly #values = new Map<Branch, WeakMap<WeakKey, Json>>();

  constructor(read: Consumers) {
    this.#read = read;
  }

  #picked(value: Json, branch: Branch): Json {
    let next = value;
    if (value !== null && typeof value === 'object') {
      let values = this.#values.get(branch);
      if (values === undefined) {
        values = new WeakMap();
        this.#values.set(branch, values);
      }
      next = values.get(value) ?? picked(value, branch);
      values.set(value, next);
    }
    return next;
  }

  #props(node: RenderedModule): RenderedProps {
    const reads = this.#read.modules.get(`${node.module}#${node.name}`);
    if (reads === undefined) return node.props;
    return withFields(node.props, (value, name) => {
      const branch = reads.get(name);
      if (branch === undefined || node.nested?.includes(name) === true || holdsRendering(value))
        return value;
      return this.#picked(value as Json, branch);
    });
  }

  #client(node: RenderedClient): RenderedClient {
    const { part } = node;
    const reads = this.#read.clients.get(node.component);
    if (reads === undefined) return node;
    const props = withFields(part.props, (value, name) => {
      const branch = reads.get(name);
      return branch === undefined ? value : this.#picked(value, branch);
    });
    // The client can inspect elements handed to it in a slot or site before React renders them.
    return props === part.props ? node : { ...node, part: { ...part, props } };
  }

  // eslint-disable-next-line sonarjs/function-return-type -- A rendered tree is a recursive union of nodes, lists and scalars.
  #tree(tree: Rendered): Rendered {
    if (typeof tree !== 'object' || tree === null) return tree;
    if (Array.isArray(tree)) {
      return withItems(tree as readonly Rendered[], (item) => this.#tree(item));
    }
    const node = tree as Node;
    switch (node.kind) {
      case 'module': {
        const props = this.#props(node);
        // An application wrapper can inspect the original props of any descendant element.
        const children = isSuspense(node)
          ? withItems(node.children, (child) => this.#tree(child))
          : node.children;
        return props === node.props && children === node.children
          ? node
          : { ...node, props, children };
      }
      case 'element':
      case 'fragment': {
        const children = withItems(node.children, (child) => this.#tree(child));
        return children === node.children ? node : { ...node, children };
      }
      case 'client': {
        return this.#client(node);
      }
      case 'deferred': {
        // Record the parts reached through transparent ancestors before their content arrives.
        this.#deferred ??= new Set();
        this.#deferred.add(node.part);
        return node;
      }
      case 'shared': {
        return node;
      }
    }
  }

  async #parts(parts: NonNullable<RenderResult['parts']>, eligible: ReadonlySet<string>) {
    const answer = await parts;
    if (!answer.ok) return answer;
    const projected = withFields(answer.value.parts, (part, name) =>
      eligible.has(name) ? this.#tree(part) : part,
    );
    return projected === answer.value.parts
      ? answer
      : { ...answer, value: { ...answer.value, parts: projected } };
  }

  result(rendered: RenderResult): RenderResult {
    const tree = this.#tree(rendered.tree);
    const { parts } = rendered;
    if (parts === undefined || this.#deferred === undefined)
      return tree === rendered.tree ? rendered : { ...rendered, tree };
    return { ...rendered, tree, parts: this.#parts(parts, this.#deferred) };
  }
}

/** What this build's compiled consumers may receive. Its source renders are kept complete. */
export function propertyProjectionOf(
  programs: readonly ComponentProgram[],
): ((rendered: RenderResult) => RenderResult) | undefined {
  const reads = programs.find((program) => program.propertyReads !== undefined)?.propertyReads;
  if (reads === undefined) return undefined;
  const consumers = { clients: consumersOf(reads.clients), modules: consumersOf(reads.modules) };
  return (rendered) =>
    rendered.tree === null ? rendered : new Outgoing(consumers).result(rendered);
}
