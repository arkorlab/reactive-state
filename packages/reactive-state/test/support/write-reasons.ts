/**
 * Whether a route's private reason names a write between calls: one the compile reads
 * (`… writes between calls`), or one a global may take (`… may write between calls`), which is how a
 * written prototype or another written global is said. `before` is text the reason must carry just
 * ahead of those words, where a row names the writer.
 */
export function writesBetweenCalls(reason: string | undefined, before = ''): boolean {
  return (
    reason !== undefined &&
    (reason.includes(`${before}writes between calls`) ||
      reason.includes(`${before}may write between calls`))
  );
}
