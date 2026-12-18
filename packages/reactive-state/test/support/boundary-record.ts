import { byCodeUnits } from '../../src/compiler/splice.ts';
import type {
  BoundaryDescription,
  ClientUnit,
  Given,
  PartContents,
  ViewDescription,
} from './boundary-description.ts';
import type { BoundaryMetrics } from './boundary-metrics.ts';

/**
 * The text a row of `compiler-boundaries.test.ts` writes a description and its metrics in, for a
 * pull request that draws other boundaries to record them anew: in the row's own helpers
 * (`boundary`, `unit`, `part`, `view`, the givens by name), what a field holds none of left out.
 */

/** The givens the rows name, by what they hand. */
const GIVENS: ReadonlyMap<string, string> = new Map([
  [JSON.stringify({ props: 'all', slots: false, states: true }), 'PROPS_AND_STATES'],
  [JSON.stringify({ props: 'all', slots: true, states: true }), 'WHOLE'],
  [JSON.stringify({ props: [], slots: false, states: true }), 'STATES'],
]);

/** `text` as a string literal. */
function quoted(text: string): string {
  const escaped = text.replaceAll('\\', String.raw`\\`).replaceAll("'", String.raw`\'`);
  return `'${escaped}'`;
}

/** `key` as an object literal writes it. */
function keyOf(key: string): string {
  return /^[A-Za-z_$][\w$]*$/u.test(key) ? key : quoted(key);
}

/** `values` as an array literal; none where there are none. */
function listOf(values: readonly string[]): string | undefined {
  return values.length === 0 ? undefined : `[${values.map((value) => quoted(value)).join(', ')}]`;
}

/** An object literal of the entries that hold something. */
function objectOf(entries: Readonly<Record<string, string | undefined>>): string {
  const kept = Object.entries(entries).flatMap(([key, value]) =>
    value === undefined ? [] : [`${keyOf(key)}: ${value}`],
  );
  return kept.length === 0 ? '{}' : `{ ${kept.join(', ')} }`;
}

/** `given` by its name, or written out. */
function givenOf(given: Given): string {
  const props = given.props === 'all' ? "'all'" : (listOf(given.props) ?? '[]');
  const written = `{ props: ${props}, slots: ${String(given.slots)}, states: ${String(given.states)} }`;
  return GIVENS.get(JSON.stringify(given)) ?? written;
}

/** `unit` as `unit(name, { … })`. */
function unitOf(unit: ClientUnit): string {
  const fields = objectOf({
    elements: listOf(unit.elements),
    exported: unit.exported === undefined ? undefined : quoted(unit.exported),
    locals: listOf(unit.locals),
    natives: listOf(unit.natives),
    props: listOf(unit.props),
    receives: listOf(unit.receives),
    renders: listOf(unit.renders),
    resolves: listOf(unit.resolves),
    sites: listOf(unit.sites),
    slots: listOf(unit.slots),
    subscribes: listOf(unit.subscribes),
  });
  return fields === '{}' ? `unit(${quoted(unit.name)})` : `unit(${quoted(unit.name)}, ${fields})`;
}

/** `contents` as `part({ … })`. */
function partOf(contents: PartContents): string {
  const fields = objectOf({
    props: listOf(contents.props),
    sites: listOf(contents.sites),
    slots: listOf(contents.slots),
    states: listOf(contents.states),
  });
  return `part(${fields === '{}' ? '' : fields})`;
}

/** `view` as `view({ … })`. */
function viewOf(view: ViewDescription): string {
  const clients = view.clients.map(
    ({ given, unit }) => `{ given: ${givenOf(given)}, unit: ${quoted(unit)} }`,
  );
  return `view(${objectOf({
    clients: `[${clients.join(', ')}]`,
    elements: listOf(view.elements),
    props: listOf(view.props),
    slots: listOf(view.slots),
  })})`;
}

/** `metrics` as an object literal, the states of its extent in the order of their names. */
function metricsOf(metrics: BoundaryMetrics): string {
  const extent = Object.entries(metrics.extent)
    .toSorted(([a], [b]) => byCodeUnits(a, b))
    .map(([key, count]) => `${keyOf(key)}: ${String(count)}`);
  return objectOf({
    extent: extent.length === 0 ? '{}' : `{ ${extent.join(', ')} }`,
    jsx: String(metrics.jsx),
    props: `{ count: ${String(metrics.props.count)}, whole: ${String(metrics.props.whole)} }`,
    states: String(metrics.states),
  });
}

/** The text of a row of a planner's input, of the `planner` that draws it and its `suite`. */
export function recordedMetrics(
  { planner, suite }: { readonly planner: string; readonly suite: string },
  metrics: BoundaryMetrics,
): string {
  return `  { metrics: ${metricsOf(metrics)}, planner: ${quoted(planner)}, suite: ${quoted(suite)} },\n`;
}

/** The text of a row of `description` and its `metrics`. */
export function recordedRow(description: BoundaryDescription, metrics: BoundaryMetrics): string {
  const { component, direct, entry, host } = description;
  const written = objectOf({
    component: quoted(component),
    direct: direct === undefined ? undefined : quoted(direct),
    entry: quoted(entry),
    host: host === undefined ? undefined : givenOf(host),
    part: partOf(description.part),
    units: `[\n      ${description.units.map((unit) => unitOf(unit)).join(',\n      ')},\n    ]`,
    view: description.view === undefined ? undefined : viewOf(description.view),
  });
  return `  {\n    description: boundary(${written}),\n    metrics: ${metricsOf(metrics)},\n  },\n`;
}
