import { verifiedPropertyBuild } from './property-build.ts';
import type { Elements } from './render.ts';

/** The authority may use its analysis of these client exports for this build's host. */
interface ProjectionRequest {
  readonly projection: string;
}

const registrations = new WeakMap<Elements, ProjectionRequest>();

/** Only the exports the compiler analyzed need to match. Checked once as the module loads. */
function agrees(
  table: Readonly<Record<string, unknown>>,
  expected: Readonly<Record<string, unknown>>,
): boolean {
  return Object.entries(expected).every(
    ([key, value]) => Object.hasOwn(table, key) && Object.is(table[key], value),
  );
}

/**
 * Called by a generated elements module with the references of its analyzed source exports.
 * A registry supplied by another caller, including a copy of this registry with other clients,
 * keeps receiving full props. The generated maps are readonly; keep them fixed while a render
 * is waiting for the authority or for the same response's deferred parts.
 */
export function registerProjectedElements(
  elements: Elements,
  expected: {
    readonly clients: Readonly<Record<string, unknown>>;
    readonly modules: Readonly<Record<string, unknown>>;
  },
): void {
  if (
    !verifiedPropertyBuild(elements.build) ||
    !agrees(elements.modules, expected.modules) ||
    !agrees(elements.clients, expected.clients)
  )
    return;
  Object.freeze(elements.modules);
  Object.freeze(elements.clients);
  Object.freeze(elements);
  registrations.set(elements, Object.freeze({ projection: elements.build }));
}

/** Add only the two cached components a generated root's entry can supply beside its registry. */
export function withSharedElements(
  elements: Elements,
  { sharedChild, shellOuter }: Pick<Elements, 'sharedChild' | 'shellOuter'>,
): Elements {
  const derived = {
    ...elements,
    ...(sharedChild !== undefined && { sharedChild }),
    ...(shellOuter !== undefined && { shellOuter }),
  };
  const request = registrations.get(elements);
  if (request !== undefined) registrations.set(Object.freeze(derived), request);
  return derived;
}

/** Internal request metadata; no part of a browser-supplied request can attest a registry. */
export function projectionOf(elements: Elements): ProjectionRequest | undefined {
  return registrations.get(elements);
}
