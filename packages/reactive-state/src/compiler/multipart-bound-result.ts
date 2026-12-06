/** Repeated bindings preserve a possible multipart body without proving each bind history. */
export function boundMultipartResult(
  result: string | undefined,
  bindings: number,
): string | undefined {
  if (result === undefined || bindings === 1) return result;
  return 'possible multipart boundary';
}
