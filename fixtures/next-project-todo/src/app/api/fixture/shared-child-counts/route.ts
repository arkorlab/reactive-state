/** The fixture's isolate counters, kept out of the compiled application's runtime route. */
const COUNTS: unique symbol = Symbol.for('arkorlab.reactive-state.shared-children.counts');
const SHELL_COUNTS: unique symbol = Symbol.for('arkorlab.reactive-state.shells.counts');
const HTTP_NOT_FOUND = 404;

/** Whether `presented` is `expected`, without revealing where the tokens differ. */
function sameToken(presented: string, expected: string): boolean {
  let differs = Math.abs(presented.length - expected.length);
  for (let index = 0; index < expected.length; index += 1) {
    differs += Math.abs((presented.codePointAt(index) ?? 0) - (expected.codePointAt(index) ?? 0));
  }
  return differs === 0;
}

/** A snapshot for this fixture's smoke and browser measurements, with its internal token alone. */
export function GET(request: Request): Response {
  const token = process.env['REACTIVE_ENGINE_TOKEN'];
  const presented = request.headers.get('x-reactive-internal');
  if (token === undefined || token === '' || presented === null || !sameToken(presented, token)) {
    return new Response(null, { status: HTTP_NOT_FOUND });
  }
  const held = globalThis as typeof globalThis & {
    [COUNTS]?: Readonly<Record<string, number>>;
    [SHELL_COUNTS]?: Readonly<Record<string, number>>;
  };
  return Response.json(
    {
      sharedChildren: {
        captureHtmlRenders: 0,
        htmlRenders: 0,
        keptHits: 0,
        keptMisses: 0,
        references: 0,
        renders: 0,
        ...held[COUNTS],
      },
      shells: {
        captures: 0,
        outerRenders: 0,
        resumedParts: 0,
        resumes: 0,
        resumesDenied: 0,
        resumesMoved: 0,
        ...held[SHELL_COUNTS],
      },
    },
    { headers: { 'cache-control': 'private, no-store' } },
  );
}
