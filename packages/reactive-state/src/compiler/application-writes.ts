import type { Written, WriteReading } from './cross-write-types.ts';
import { writtenAcross } from './cross-writes.ts';
import { environmentWriter, readsEnvironment } from './environment-writes.ts';
import { prepareNativeBind } from './native-bind-sight.ts';
import { nativeGlobalRead, nativeGlobalWriters } from './native-global-writes.ts';
import { rememberPrototypeLending } from './native-prototype-lending.ts';
import { lentReadHolders } from './native-prototype-reads.ts';
import { rememberPrototypeSlots } from './native-prototype-slots.ts';
import { requestInitializedFiles } from './request-load-initialization.ts';
import { isScript } from './typescript.ts';

/** The prototype every object inherits, which a board's member reads read. */
const OBJECT_PROTOTYPE = 'Object.prototype';

/** Application roots may change imported module state and native global inputs. */
export class ApplicationWrites {
  readonly #written: ReadonlyMap<string, Written>;
  readonly #environmentWriter: string | undefined;
  readonly #nativeGlobalWriters: ReadonlyMap<string, string>;
  readonly #reading: WriteReading;
  readonly #lentHolders = new Map<string, readonly string[]>();

  constructor(files: Iterable<string>, reading: WriteReading) {
    const reached = [...files];
    this.#reading = reading;
    // What reads a construction's `.bind` as the native one asks the whole program first.
    prepareNativeBind(reached, reading.parse);
    // What a module lends every value through a native prototype is read before any write.
    const lender = rememberPrototypeLending(reached, reading.parse);
    // Whether what arrays inherit holds a number's key: read of every module the application runs.
    rememberPrototypeSlots(reached, reading.parse);
    this.#written = writtenAcross(reached, reading);
    const late = requestInitializedFiles(reached, reading);
    this.#environmentWriter = environmentWriter(reached, reading.parse, reading, late);
    const writers = nativeGlobalWriters(reached, reading.parse, reading, late);
    // A lending the compile cannot read may hand any value to any read, as a write there would.
    this.#nativeGlobalWriters =
      lender === undefined || writers.has(OBJECT_PROTOTYPE)
        ? writers
        : new Map([...writers, [OBJECT_PROTOTYPE, lender]]);
  }

  /**
   * The first value `file` may read of what a module lends through a native prototype after another
   * request changes it: of a module that holds it (`lentReadHolders`), each read once.
   */
  #lentWrittenIn(file: string): Written | undefined {
    let holders = this.#lentHolders.get(file);
    if (holders === undefined) {
      holders = lentReadHolders(file, this.#reading);
      this.#lentHolders.set(file, holders);
    }
    for (const holder of holders) {
      const written = this.#written.get(holder);
      if (written !== undefined) return written;
    }
    return undefined;
  }

  /** The first value these reader files may read after another request changes it. */
  firstIn(files: readonly string[]): Written | undefined {
    for (const file of files) {
      if (
        this.#environmentWriter !== undefined &&
        isScript(file) &&
        readsEnvironment(this.#reading.parse(file), this.#reading)
      ) {
        return {
          holder: file,
          name: 'process.env',
          writer: this.#environmentWriter,
          global: 'process.env',
        };
      }
      if (isScript(file)) {
        const native = nativeGlobalRead(
          this.#reading.parse(file),
          this.#nativeGlobalWriters,
          this.#reading,
        );
        if (native !== undefined)
          return { holder: file, name: native.name, writer: native.writer, global: native.name };
      }
      const written = this.#written.get(file) ?? this.#lentWrittenIn(file);
      if (written !== undefined) return written;
    }
    return undefined;
  }
}
