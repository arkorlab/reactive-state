/**
 * Whether the compile reads what code writes between calls as a shell's judgement reads it
 * (`shell-shape.ts`): with the stricter walk this branch adds — the names a value is reached through
 * (`written-aliases.ts`), what a helper does of what it is handed (`param-writes.ts`), a name a module
 * holds a value by (`held-names.ts`) — which the judgements of shared views and shared children do
 * not take: theirs stay the fifth version's. Set for as long as a shell is judged (`strictly`), with
 * a `Reach` of its own, whose facts it alone reads.
 */

const reading = { strict: false };

/** Whether a shell is being judged (above). */
export function isStrict(): boolean {
  return reading.strict;
}

/** What `run` answers, read as a shell's judgement reads code (above). */
export function strictly<Answer>(run: () => Answer): Answer {
  const was = reading.strict;
  reading.strict = true;
  try {
    return run();
  } finally {
    reading.strict = was;
  }
}
