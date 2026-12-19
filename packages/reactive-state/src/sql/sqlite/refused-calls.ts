import { tableReads } from '../../server/context.ts';
import { sentBy } from './sent.ts';

/**
 * What a render may not call of a tracked D1 binding or of a session of it: its method, refused as
 * a fault of the render's. They stand apart from `client.ts`, which holds the plans and the tracked
 * statements.
 */

/** What notes a render's reads (`tableReads`), in a render. */
type Note = NonNullable<ReturnType<typeof tableReads>>;

/**
 * Notes `refused` as the render's fault, through `note`: what the evaluation answers of it is the
 * render's outcome, whatever its code does with the refusal it is answered.
 */
export function noteFault(note: Note, refused: Error): void {
  const fault = (): Promise<never> => Promise.reject(refused);
  void note(fault).catch(() => {
    // Noted as the render's: the call's own answer is the refusal.
  });
}

/**
 * A method a render may not call: a fault of the render's, whatever its code does with it, noted
 * as such and thrown as the method is called, of a method that answers at once (`prepare`) too.
 */
export function refusedInRender(
  target: unknown,
  name: PropertyKey,
  value: (...args: unknown[]) => unknown,
) {
  return (...args: unknown[]): unknown => {
    const note = tableReads();
    if (note === undefined)
      return sentBy(target, name, args, () => Reflect.apply(value, target, args));
    const refused = new Error(
      `A render runs no D1 \`${String(name)}\`: query by statements, which are followed.`,
    );
    noteFault(note, refused);
    throw refused;
  };
}
