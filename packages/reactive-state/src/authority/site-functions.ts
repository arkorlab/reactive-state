import type { SiteDescriptor, SiteInputs, SiteRendering } from '../program.ts';
import type { CheckedItem } from './items.ts';
import type { ClientOutput, Skeleton } from './skeleton.ts';

/**
 * What a client part keeps beside it, which the memo keeps of it as plain data (`render.ts`): the
 * functions of its sites, for each render to render the sites its view shows, and what its lists
 * show at first. A copy of the part that holds other slots — a render's second step puts the parts
 * it deferred in a part's slots so (`deferral.ts`) — keeps the same beside it (`withSlots`).
 */

/**
 * A site's functions: its guard, where it stands under conditions, and its render — or, for a list,
 * its items.
 */
export type SiteFunctions = Pick<SiteDescriptor, 'guard'> & SiteRendering<SiteInputs>;

/** What a client part keeps beside it. */
interface Beside {
  /** The functions of each of its sites, by the site. */
  readonly functions: Readonly<Record<string, SiteFunctions>>;
  /**
   * The items each list of it shows at first, as its states' first values make them and the render
   * checked them, by the site: what a render renders of a list its view does not name, its
   * function run no more.
   */
  readonly first: ReadonlyMap<string, readonly CheckedItem[]>;
  /** Its invalid first lists, whose requested overrides are chosen before an ancestor can refuse them. */
  readonly invalid: ReadonlyMap<string, string>;
}

const BESIDE = new WeakMap<ClientOutput, Beside>();

/** Keeps `beside` beside the client part `output`, as the render made both. */
export function keepBeside(output: ClientOutput, beside: Beside): void {
  BESIDE.set(output, beside);
}

/** The functions of the site `site` of `output`, of its inputs; none for a site it has not. */
export function siteFunctions(output: ClientOutput, site: string): SiteFunctions | undefined {
  const functions = BESIDE.get(output)?.functions;
  return functions !== undefined && Object.hasOwn(functions, site) ? functions[site] : undefined;
}

/** A first list's original refusal, where no explicit child view replaced its initial choice. */
export function firstListFailure(output: ClientOutput): string | undefined {
  return BESIDE.get(output)?.invalid.values().next().value;
}

/** The items of each list of `output` that shows at first, by its site. */
export function firstItems(output: ClientOutput): ReadonlyMap<string, readonly CheckedItem[]> {
  return BESIDE.get(output)?.first ?? new Map();
}

/** A copy of the client part `output` that holds `slots` in place of its own, keeping the same beside it. */
export function withSlots(
  output: ClientOutput,
  slots: Readonly<Record<string, Skeleton>>,
): ClientOutput {
  const copy: ClientOutput = { ...output, slots };
  const beside = BESIDE.get(output);
  if (beside !== undefined) {
    BESIDE.set(copy, beside);
  }
  return copy;
}
