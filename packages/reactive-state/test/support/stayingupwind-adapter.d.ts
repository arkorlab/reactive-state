// The published `@stayingupwind/adapter` 0.6.0 exports `bundleDurableObjects` at run time, but types
// only its `./project-config` entry, so the suites that bundle an authority with it read the root
// entry through this declaration: the parts of the result they use, no more. Drop it with the
// release that types the root entry.
declare module '@stayingupwind/adapter' {
  export interface BundledDurableObject {
    readonly inputs: readonly string[];
    readonly source: string;
    readonly trace: {
      readonly externals: readonly string[];
      readonly inputs: readonly { readonly file: string }[];
    };
  }

  export function bundleDurableObjects(
    projectDir: string,
    declarations: readonly {
      // eslint-disable-next-line unicorn/no-keyword-prefix -- the declaration's field, as the adapter names it
      readonly className: string;
      readonly module: string;
      readonly name: string;
    }[],
  ): Promise<BundledDurableObject[]>;
}
