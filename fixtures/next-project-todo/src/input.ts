// An operation checks its input after its permission and before it writes: a throw here writes
// nothing. The generated operation boundary reports it as a definitive rejection, not a network
// failure whose commit outcome is unknown.
// A length is counted as the database counts it (SQLite's `length()`: code points), so that what
// an operation takes is what the column's CHECK takes of a bound state.
export function requiredText(form: FormData, key: string, maxLength: number): string {
  const raw = form.get(key);
  if (typeof raw !== 'string') throw new TypeError(`${key} must be text`);
  const value = raw.trim();
  const length = [...value].length;
  if (length === 0 || length > maxLength) {
    throw new RangeError(`${key} must contain 1..${maxLength} characters`);
  }
  return value;
}
