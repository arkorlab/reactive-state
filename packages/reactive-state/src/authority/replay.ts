import type { BoundRow, SiteInputs } from '../program.ts';
import type { BindingClaims } from './bindings.ts';
import { keyTag, shortDigest } from './canonical.ts';
import type { RowChange } from './dependencies.ts';
import { denied } from './errors.ts';
import { Call, CallTimeoutError } from './evaluation.ts';
import { handedAt } from './handed.ts';
import { itemsWithin } from './items.ts';
import type { MemoEntry } from './memo.ts';
import { evaluated, functionsOf, isForbidden, keptOf, memoKey, siteShows } from './render.ts';
import type { Renderer } from './renderer.ts';
import { isBoundState } from './row-reads.ts';
import { type SiteFunctions, siteFunctions } from './site-functions.ts';
import { checkedInputs, declaredOf } from './sites.ts';
import {
  type ComponentStep,
  isSiteStep,
  lastComponentStep,
  type Output,
  type Skeleton,
  type SkeletonInstance,
  type SiteStep,
  type Step,
} from './skeleton.ts';
import { type Child, type InstanceNode, isDescriptor, isNode, rendered } from './tree.ts';

/**
 * A write's binding, held to what the page's root renders now: the root is rendered again with the
 * props the binding names, and then each component along its path — the memo's rendering of each
 * where it holds one, and only that component evaluated where it does not, or where what it holds
 * read a store's table: of the component whose state it is, always; of those above it, unless
 * what the stores' logs hold past what the authority committed, read in the write's turn once the
 * walk is done, changed nothing it read (`replayPath`) — each found again where it stands in what
 * its parent renders now (its
 * region, and its ordinal among those of its id and key there), whatever its props are now; each
 * dynamic site on the way rendered again with the inputs it was rendered with when the binding was
 * issued. The component whose state it is must still be rendered with the props it was then, bind
 * the state to the same field, and have a setter for it. So a write is made under the application's
 * own control flow as it is now: a component or a parent of it that refuses the session refuses the
 * write (403); one no longer rendered where it was, one rendered with other props, or one whose
 * state binds another field now — a record moved elsewhere, a permission that renders another
 * component in its place — leaves the write nothing to write to (`changed`). A row a state binds is
 * found as the component answered it, which a read of its row always evaluates — of what it was
 * handed as its parent rendered it (`handedAt`), where the memo answered the parent: its
 * condition's values are what the application's code computed for this write, and no token carries
 * them.
 */

/**
 * A component as the walk finds it: as the memo holds its rendering, or as its program answered;
 * or what a dynamic site rendered, which the next component is found in.
 */
type Found =
  | { readonly from: 'content'; readonly content: Child }
  | { readonly from: 'evaluation'; readonly answered: unknown; readonly digest: string }
  | { readonly from: 'memo'; readonly output: Output; readonly digest: string };

/**
 * A walk of a binding's path: its render; the tables read through a store; the renderings of a
 * store's table the memo answered above the writing component, which the logs are held to once the
 * walk is done (`taken`), where it may answer any (`tentative`); and whether the writing component
 * stood in the memo's rendering of its parent with nothing kept of what it was handed, which no
 * evaluation could be made of (`unhanded`).
 */
interface Walk {
  readonly renderer: Renderer;
  readonly stores: ReadonlySet<string>;
  readonly tentative: boolean;
  readonly taken: MemoEntry[];
  readonly missed: { unhanded: boolean };
}

/** What the stores' logs hold past what the authority committed, read in the write's turn. */
type Unread = () => Promise<readonly RowChange[] | undefined>;

/**
 * What a tentative walk of a write's path is given: what reads the stores' logs in the write's turn,
 * and the write's call's timeout, which the walk's own call shares the deadline of.
 */
interface Tentative {
  readonly unread: Unread;
  readonly timeoutMs: number;
}

/**
 * What share of the write's time left the read of the logs at the end of a tentative walk may take:
 * the rest is the walk's made again, evaluating, should the read not answer in it.
 */
const LOG_SHARE = 0.5;

/**
 * What the stores' logs hold past what the authority committed (`unread`), read within `call`'s
 * time and within its share of it (`LOG_SHARE`): nothing where the share runs out first, so that the
 * walk made again still has the rest. The read goes on unwaited, and commits nothing.
 */
async function readWithin(call: Call, unread: Unread): Promise<readonly RowChange[] | undefined> {
  const share = (call.deadline - performance.now()) * LOG_SHARE;
  if (share <= 0) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, share, undefined);
  });
  try {
    return await call.within(async () => Promise.race([unread(), late]));
  } finally {
    clearTimeout(timer);
  }
}

/** What a binding's path, walked, answers: the row it binds, its state found, or `changed`. */
type Replayed = BoundRow | 'changed' | 'found';

/**
 * Whether the memo answers its rendering `kept` of a component of the path: one that read no store's
 * table, as ever. One that did is as fresh as the logs' committed reads: only a tentative walk takes
 * it, above the writing component (`last`), where it read nothing a log does not tell of — what
 * only the request answers, the clock, chance, another service — and keeps it among what the logs
 * are held to once the walk is done (`taken`).
 */
function answers(walk: Walk, kept: MemoEntry, last: boolean): boolean {
  if (!kept.dependencies.reads(walk.stores)) return true;
  if (last || !walk.tentative || kept.requestBound !== undefined || kept.untracked !== undefined) {
    return false;
  }
  walk.taken.push(kept);
  return true;
}

/** The tables the renderer's database reads through a store, by their names. */
function storeTables({ definition }: Renderer): ReadonlySet<string> {
  const tables = new Set<string>();
  for (const [name, table] of definition.tables) {
    if (table.external !== undefined) tables.add(name);
  }
  return tables;
}

/**
 * A component of the path: as the memo holds it, or evaluated alone. A refusal is the session's.
 * What the memo holds of a store's table is as fresh as the log's last read, and a commit of the
 * authority's lets go of what it read at once: a membership the log has not told of the end of
 * would pass the write, so a rendering that read one is evaluated again but as `answers` says.
 */
async function componentAt(
  walk: Walk,
  component: string,
  instance: Pick<InstanceNode, 'children' | 'nodes' | 'props'>,
  last: boolean,
): Promise<Found | undefined> {
  const { renderer } = walk;
  const program = renderer.programs.get(component);
  if (program === undefined) {
    return undefined;
  }
  const digest = shortDigest(instance.props);
  // Bound to the request where what the rendering read was, as evaluating it would be.
  const kept = keptOf(renderer, memoKey(renderer, component, instance));
  if (kept !== undefined && answers(walk, kept, last)) {
    return { digest, from: 'memo', output: kept.output };
  }
  try {
    const answered = await evaluated(renderer, program, instance, undefined);
    return { answered, digest, from: 'evaluation' };
  } catch (error) {
    if (isForbidden(error)) {
      return { digest, from: 'memo', output: { kind: 'refused' } };
    }
    throw error;
  }
}

/**
 * The component `step` names in a region of what a component rendered, as the memo keeps it — the
 * region's components hold their place — and not inside another component it renders.
 */
function inSkeleton(tree: Skeleton, step: ComponentStep): SkeletonInstance | undefined {
  const pending: unknown[] = [tree];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (Array.isArray(item)) {
      pending.push(...(item as readonly unknown[]));
    } else if (typeof item === 'object' && item !== null) {
      /** A skeleton's node, as its kind says what it is. */
      type SkeletonNode = Exclude<Skeleton, readonly Skeleton[] | boolean | number | string | null>;

      const node = item as SkeletonNode;
      switch (node.kind) {
        case 'instance': {
          if (
            node.component === step.c &&
            keyTag(node.key) === step.k &&
            node.region === step.r &&
            node.ordinal === step.n
          ) {
            return node;
          }
          break;
        }
        case 'fragment': {
          pending.push(...node.children);
          break;
        }
        case 'element':
        case 'module': {
          pending.push(...node.children, ...Object.values(node.props));
          break;
        }
        // JSON a prop holds, and an action: no component is in either.
        default: {
          break;
        }
      }
    }
  }
  return undefined;
}

/**
 * The components of a region of what a program answered, in the order a render numbers them in: a
 * list's items, an element's children and then its props — never inside a component, nor in what
 * a component is handed as its children.
 */
function* instanceNodes(child: unknown): Generator<InstanceNode> {
  if (Array.isArray(child)) {
    for (const item of child as readonly unknown[]) {
      yield* instanceNodes(item);
    }
    return;
  }
  if (!isNode(child)) {
    return;
  }
  switch (child.kind) {
    case 'instance': {
      yield child;
      break;
    }
    case 'fragment': {
      yield* instanceNodes(child.children);
      break;
    }
    case 'element':
    case 'module': {
      yield* instanceNodes(child.children);
      for (const value of Object.values(child.props)) {
        yield* instanceNodes(value);
      }
      break;
    }
  }
}

/** The component `step` names among a region of what a program answered: its node. */
function inChildren(region: Child, step: ComponentStep): InstanceNode | undefined {
  let ordinal = 0;
  for (const node of instanceNodes(region)) {
    if (node.component === step.c && keyTag(node.key) === step.k) {
      if (ordinal === step.n) {
        return node;
      }
      ordinal += 1;
    }
  }
  return undefined;
}

/** The region `name` of a component's rendering, as the memo keeps it: its tree, or a slot. */
function regionOfOutput(output: Output, name: string): Skeleton | undefined {
  if (output.kind === 'tree') {
    return name === '' ? output.tree : undefined;
  }
  if (output.kind === 'client' && Object.hasOwn(output.slots, name)) {
    return output.slots[name];
  }
  return undefined;
}

/** The region `name` of what a program answered: its tree, or a slot of its client part. */
function regionOfAnswer(answered: unknown, name: string): Child | undefined {
  if (!isDescriptor(answered)) {
    return name === '' ? rendered(answered) : undefined;
  }
  return Object.hasOwn(answered.slots, name) ? rendered(answered.slots[name]) : undefined;
}

/**
 * What the site `step` names renders, with the inputs it was rendered with — of a list, the item of
 * its key: nothing where it is no site, where its conditions no longer hold of them — a parent's own
 * condition changed since the binding was issued inside it — or where the list holds no item of the
 * key now.
 */
function siteContent(found: Found, step: SiteStep): Found | undefined {
  let functions: SiteFunctions | undefined;
  let inputs: SiteInputs;
  if (found.from === 'memo') {
    const { output } = found;
    if (output.kind !== 'client' || !Object.hasOwn(output.sites, step.s)) {
      return undefined;
    }
    const declared = output.sites[step.s];
    functions = siteFunctions(output, step.s);
    inputs = checkedInputs(step.s, declared ?? { inputs: [], kinds: {} }, step.i);
  } else if (found.from === 'evaluation' && isDescriptor(found.answered)) {
    const { sites, states } = found.answered;
    const site = Object.hasOwn(sites, step.s) ? sites[step.s] : undefined;
    if (site === undefined) {
      return undefined;
    }
    functions = functionsOf(site);
    inputs = checkedInputs(step.s, declaredOf(site, states), step.i);
  } else {
    return undefined;
  }
  if (functions === undefined || !siteShows(functions, inputs)) {
    return undefined;
  }
  if (functions.each === undefined) {
    return step.k === undefined
      ? { content: rendered(functions.render(inputs)), from: 'content' }
      : undefined;
  }
  // A list whose items break its rules since holds the binding's item no more: the write is
  // refused as changed, not failed.
  const item = itemsWithin(step.s, functions.each, inputs)?.find(
    (each) => keyTag(each.key) === step.k,
  );
  return item === undefined ? undefined : { content: rendered(item.render()), from: 'content' };
}

/** The region `name` of what `found` renders: a program's answer, or a site's rendering. */
function regionOf(
  found: Exclude<Found, { readonly from: 'memo' }>,
  name: string,
): Child | undefined {
  if (found.from === 'content') {
    return name === '' ? found.content : undefined;
  }
  return regionOfAnswer(found.answered, name);
}

/**
 * The component `step` names, where `found` renders it; nothing where it renders it no more. The
 * last of the path (`last`) is the one whose state the binding writes: where the memo answered its
 * parent, of a tentative walk, it is found by what it was handed there, and held to the rule of the
 * writing component; of any other walk, as its parent's rendering holds it, since a rendering the
 * memo answered there read no store's table of its own or of any component it renders.
 */
async function located(
  walk: Walk,
  found: Found,
  step: ComponentStep,
  last: boolean,
): Promise<Found | undefined> {
  if (found.from === 'memo') {
    const region = regionOfOutput(found.output, step.r);
    const kept = region === undefined ? undefined : inSkeleton(region, step);
    if (kept === undefined) {
      return undefined;
    }
    if (!last || !walk.tentative) {
      return { digest: kept.digest, from: 'memo', output: kept.output };
    }
    const handed = handedAt(kept);
    if (handed === undefined) {
      walk.missed.unhanded = true;
      return undefined;
    }
    return componentAt(walk, step.c, handed, true);
  }
  const region = regionOf(found, step.r);
  const node = region === undefined ? undefined : inChildren(region, step);
  return node === undefined ? undefined : componentAt(walk, step.c, node, last);
}

/** The next component of the path, where `found` renders it; nothing where it renders it no more. */
async function next(
  walk: Walk,
  found: Found,
  step: Step,
  last: boolean,
): Promise<Found | undefined> {
  if (isSiteStep(step)) {
    return siteContent(found, step);
  }
  const at = await located(walk, found, step, last);
  // The component whose state the binding writes is pinned by its props: rendered with others
  // now, it is another component's state, whatever stands where it stood.
  if (at === undefined || at.from === 'content') {
    return undefined;
  }
  return step.p === undefined || step.p === at.digest ? at : undefined;
}

/** Whether the component `found` still binds the state `key` to the field the binding names. */
function binds(found: Found, claims: BindingClaims): boolean {
  if (found.from === 'content') {
    return false;
  }
  if (found.from === 'memo') {
    const { output } = found;
    const origin =
      output.kind === 'client' && Object.hasOwn(output.states, claims.key)
        ? output.states[claims.key]
        : undefined;
    return (
      origin !== undefined &&
      'field' in origin &&
      origin.field.table === claims.table &&
      origin.field.id === claims.record &&
      origin.field.field === claims.field
    );
  }
  const { answered } = found;
  const state =
    isDescriptor(answered) && Object.hasOwn(answered.states, claims.key)
      ? answered.states[claims.key]
      : undefined;
  return (
    isBoundState(state) &&
    state.table === claims.table &&
    state.id === claims.record &&
    state.field === claims.field
  );
}

/** The row the state `key` of the component `found` binds, as its program answered it. */
function rowOf(found: Found, key: string): BoundRow | undefined {
  if (found.from !== 'evaluation' || !isDescriptor(found.answered)) {
    return undefined;
  }
  const state = found.answered.states[key];
  return isBoundState(state) ? state.row : undefined;
}

/** Whether `found` is a component that refused the session. */
function refused(found: Found | undefined): boolean {
  return found?.from === 'memo' && found.output.kind === 'refused';
}

/** Walks the binding's path from its root, as `replayPath` says. */
async function walked(walk: Walk, claims: BindingClaims): Promise<Replayed> {
  const { renderer } = walk;
  const last = claims.path.length - 1;
  const root = { children: undefined, nodes: {}, props: claims.root.props };
  let found = await componentAt(walk, claims.root.component, root, last < 0);
  for (const [index, step] of claims.path.entries()) {
    if (refused(found)) {
      throw denied();
    }
    found = found === undefined ? undefined : await next(walk, found, step, index === last);
  }
  if (found === undefined) {
    return 'changed';
  }
  if (refused(found)) {
    throw denied();
  }
  const issuer = renderer.programs.get(lastComponentStep(claims.path)?.c ?? claims.root.component);
  if (issuer?.writable.includes(claims.key) !== true || !binds(found, claims)) {
    return 'changed';
  }
  return rowOf(found, claims.key) ?? 'found';
}

/**
 * The path walked tentatively — the memo answering, above the writing component, renderings of a
 * store's table as `answers` says — and held to what the stores' logs hold past what the authority
 * committed, read once the walk is done (`unread`), the writing component evaluated: the write
 * found its state, and no change past those committed reads touched what a rendering the memo
 * answered read. Nothing otherwise: a change; a log that cannot say, or whose read failed; the
 * writing component found with nothing kept of what it was handed; and whatever else the walk met —
 * a refusal, `changed`, a fault of a component a rendering of the memo's led it to, which may stand
 * nowhere now — which the walk made again answers, of what its components evaluate now. It runs in
 * a call of its own under the write's, of the same deadline (`Call`), so that what it faulted of is
 * not the write's; and the read of the logs takes half the time left at most (`readWithin`), so that
 * a log slow to answer leaves the walk made again the rest, and holds the queue no longer than the
 * write's time.
 */
async function tentatively(
  renderer: Renderer,
  claims: BindingClaims,
  stores: ReadonlySet<string>,
  { timeoutMs, unread }: Tentative,
): Promise<BoundRow | 'found' | undefined> {
  const what = `The tentative walk of ${claims.root.component} for a write`;
  const call = new Call(what, timeoutMs, renderer.scope.call);
  const scope = { ...renderer.scope, call };
  const walk: Walk = {
    missed: { unhanded: false },
    renderer: { ...renderer, scope },
    stores,
    taken: [],
    tentative: true,
  };
  try {
    const outcome = await walked(walk, claims);
    if (outcome === 'changed' || call.fault !== undefined || walk.missed.unhanded) return undefined;
    if (walk.taken.length === 0) return outcome;
    const changes = await readWithin(call, unread);
    if (changes === undefined) return undefined;
    return walk.taken.some((kept) => kept.dependencies.changedBy(changes)) ? undefined : outcome;
  } catch (error) {
    if (error instanceof CallTimeoutError) throw error;
    return undefined;
  } finally {
    call.close();
  }
}

/**
 * Walks the binding's path from its root: `found` where the component whose state it is still
 * binds it, and has a setter for it — the row, where a row is what it binds — and `changed` where
 * what the binding names is there no more. A component along the path that refuses the session
 * refuses the write (403); one that faults is the write's fault. Where the write's turn may read
 * the stores' logs (`tentative`), the path is walked tentatively first (`tentatively`): the logs
 * are read at its end, later than an evaluation of any component above the writing one would read
 * the store, and its answer stands where they changed nothing a rendering the memo answered read.
 * Otherwise the path is walked again, each rendering that read a store's table evaluated.
 */
export async function replayPath(
  renderer: Renderer,
  claims: BindingClaims,
  tentative?: Tentative,
): Promise<Replayed> {
  const stores = storeTables(renderer);
  if (tentative !== undefined && stores.size > 0) {
    const outcome = await tentatively(renderer, claims, stores, tentative);
    if (outcome !== undefined) return outcome;
  }
  const walk: Walk = { missed: { unhanded: false }, renderer, stores, taken: [], tentative: false };
  return walked(walk, claims);
}
