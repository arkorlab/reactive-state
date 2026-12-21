import type { Written } from './readings.ts';

/**
 * The write a refusal names, of what each of `files` answers in turn (`writtenOf`): a name the code
 * shows before the module as a whole (`*`), which is what a write the walk cannot read may reach, and
 * before one no code shows the write of (`possible`). A global a module may write (`global`), found
 * after either, does not take its place. Nothing is asked of a file past the one that answers.
 */
export function namedFirst(
  files: Iterable<string>,
  writtenOf: (file: string) => Written | undefined,
): Written | undefined {
  let unnamed: Written | undefined;
  for (const file of files) {
    const written = writtenOf(file);
    if (written === undefined) continue;
    if (written.name === '*' || written.possible !== undefined) {
      unnamed ??= written;
      continue;
    }
    if (unnamed === undefined || written.global === undefined) return written;
  }
  return unnamed;
}
