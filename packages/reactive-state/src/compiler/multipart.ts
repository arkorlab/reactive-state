import type { CallExpression, Expression, NewExpression, Node } from 'typescript/ast';

import { assignedOptionsBodies } from './multipart-assigned-options.ts';
import { possibleAwaitedOptions } from './multipart-await-options.ts';
import { bodiesOf } from './multipart-bodies.ts';
import { constructedMultipart } from './multipart-constructions.ts';
import { constructsFormData } from './multipart-formdata.ts';
import {
  type AnalysisState,
  type BodyReading,
  EMPTY_BODIES,
  isFormData,
  startAnalysis,
} from './multipart-readings.ts';
import { savedAwaitedRequestOptions } from './multipart-saved-awaited-options.ts';
import { selectedOptionBodies } from './multipart-selected-options.ts';

/** What constructing a Request or Response draws at random for a FormData multipart boundary. */

const MULTIPART_MESSAGE =
  'makes a `Request` or `Response` of `FormData`, whose multipart boundary is random';
const POSSIBLE_MESSAGE = 'possible multipart boundary';

/** What constructing a Request or Response draws at random for a FormData multipart boundary. */
export function multipartMaking(
  node: CallExpression | NewExpression,
  path: string | undefined,
): string | undefined {
  return constructedMultipart(node, path, { bodies: requestBodies, read: multipartArguments });
}

/**
 * The same body/options reader applies to direct, reflected and bound constructor arguments: the
 * bodies the reading of the options' variables finds (`multipart-bodies.ts`), then those a getter,
 * an assignment or an `await` saved in a variable may add, then options an `await` may supply. Of a
 * body, the code makes it by a shape the source shows (`constructsFormData`) or does not; one it may
 * make — an `await` of a promise that may hold one — is possibly.
 */
function multipartArguments(
  args: readonly Expression[],
  path: string | undefined,
  point: Node,
): string | undefined {
  const state = startAnalysis();
  const { ambiguous, bodies } = requestReading(args, path, point, state);
  const options = path === 'Request' ? args[1] : undefined;
  return (
    readBodies(bodies, ambiguous === true, state) ??
    readBodies(addedBodies(options, point, state), false, state) ??
    (options !== undefined &&
    possibleAwaitedOptions(options, (value, body) => {
      const candidates = body === true ? [value] : requestBodies([value, value], 'Request', point);
      return candidates.some((candidate) => constructsFormData(candidate, new Set(), true));
    })
      ? POSSIBLE_MESSAGE
      : undefined)
  );
}

/** What `bodies` draw: `FormData` of a shape the source shows, possibly, or by the options' reading. */
function readBodies(
  bodies: readonly Expression[],
  ambiguous: boolean,
  state: AnalysisState,
): string | undefined {
  if (bodies.some((body) => constructsFormData(body, new Set()))) {
    return MULTIPART_MESSAGE;
  }
  if (bodies.some((body) => constructsFormData(body, new Set(), true))) {
    return POSSIBLE_MESSAGE;
  }
  return ambiguous || bodies.some((body) => isFormData(body, { ...state, seen: new Set() }))
    ? MULTIPART_MESSAGE
    : undefined;
}

/** The bodies a Request's options show, with those a getter, an assignment or an `await` may add. */
function requestBodies(
  args: readonly Expression[],
  path: string | undefined,
  point: Node,
): readonly Expression[] {
  const state = startAnalysis();
  const options = path === 'Request' ? args[1] : undefined;
  return [
    ...requestReading(args, path, point, state).bodies,
    ...addedBodies(options, point, state),
  ];
}

/** What a Request's options show of its body, after aliases, mutations and object spreads. */
function requestReading(
  args: readonly Expression[],
  path: string | undefined,
  point: Node,
  state: AnalysisState,
): BodyReading {
  const first = args[0];
  if (path === 'Response') {
    return first === undefined ? EMPTY_BODIES : { bodies: [first], overwrites: false };
  }
  const given = path === 'Request' ? args[1] : undefined;
  return given === undefined ? EMPTY_BODIES : bodiesOf(given, point, state);
}

/**
 * The bodies a Request's options hold that the reading of their variables does not name: those of
 * options an `await` was saved in (`const options = await …`), the last body of an `Object.assign`
 * of written literals, and the body a getter returns.
 */
function addedBodies(
  given: Expression | undefined,
  point: Node,
  state: AnalysisState,
): readonly Expression[] {
  if (given === undefined) {
    return [];
  }
  const saved = savedAwaitedRequestOptions(given);
  const options = saved ?? given;
  return [
    ...(saved === undefined ? [] : bodiesOf(saved, point, state).bodies),
    ...assignedOptionsBodies(options),
    ...selectedOptionBodies(options, new Set()),
  ];
}
