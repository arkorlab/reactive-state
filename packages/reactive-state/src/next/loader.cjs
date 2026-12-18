'use strict';

// Turbopack's loader for `*.reactive.tsx` (`withReactiveState`): an import of a component's source
// gets the root entry the compile wrote for it in its place. `<root>/<src>/<id>.reactive.tsx`
// becomes a re-export of `<root>/<out>/<id>.root.tsx`, by its path from the source's directory. The
// source is not read: what it compiles to is the compile's, which wrote the entry.
//
// In `next dev` of a build that runs no authority, through the adapter, which tells it the
// directory Next.js runs in (`devProjectDir`), it compiles first, as the adapter does — skipped
// where nothing the compile reads changed — and tells Turbopack each file the compile read, whose
// change runs it again: an edit of a component, of a custom hook or of a helper is compiled as
// Next.js reloads the component. A refusal is its error, of the files the attempt read, whose repair
// runs it again. Of no such option — a production build, or `next dev` after the CLI — it answers at
// once, and compiles nothing.
//
// Of Rspack's rule (`./rspack`), which tells it the same of a build too, as no other step of Rspack's
// compiles the app, it compiles of the App Router's `app` the rule names, or of none
// (`devApp`), leaving out the bundler's own output (`devSkip`).
//
// Plain CommonJS, which Turbopack's and Rspack's loader runners require as it is, in Node, which
// loads the compile's TypeScript as the package's command line does. A promise it answers is
// awaited.

const path = process.getBuiltinModule('node:path');
const { pathToFileURL } = process.getBuiltinModule('node:url');

// The compile a bundler's plugin runs of a build that runs no authority.
const COMPILE = pathToFileURL(
  path.join(__dirname, '..', 'no-authority', 'compile-project.ts'),
).href;

const SUFFIX = '.reactive.tsx';

// What the loader answers of `context`: the entry at once, or, of `next dev`, once compiled.
function answerOf(context) {
  const options = context.getOptions();
  const entry = rewrite(context.resourcePath, options);
  return options.devProjectDir === undefined ? entry : compiledFirst(context, options, entry);
}

// `entry`, once the build `options` names is compiled as the adapter compiles it of `next dev`,
// each file the compile read told to `context`; of a refusal, each whose change may repair it,
// then thrown. Only a file under the root Turbopack reads is told: it fails a loader that tells it
// of another.
async function compiledFirst(context, options, entry) {
  const { devProjectDir, devRoot: watchedRoot = devProjectDir, devTsconfigPath } = options;
  const { compileNoAuthorityProject, repairInputs } = await import(COMPILE);
  const compile = compileNoAuthorityProject(projectOf(options), {
    projectDir: devProjectDir,
    tsconfigPath: devTsconfigPath,
  });
  // The configuration the compile reads the JSX by, whatever it comes to: one that does not parse
  // says nothing of what the compile read, and its repair runs the loader again.
  told(context, watchedRoot, configurationsOf(devProjectDir, devTsconfigPath));
  let inputs;
  try {
    ({ inputs } = await compile);
  } catch (error) {
    toldRefusal(context, watchedRoot, error, repairInputs);
    throw error;
  }
  told(context, watchedRoot, inputs);
  return entry;
}

// The configuration the compile reads the JSX of the directory `directory` by: the one
// `tsconfigPath` names, or else `tsconfig.json` and `jsconfig.json`.
function configurationsOf(directory, tsconfigPath) {
  const names = tsconfigPath === undefined ? ['tsconfig.json', 'jsconfig.json'] : [tsconfigPath];
  return names.map((name) => path.resolve(directory, name));
}

// What `options` names, as the compile takes it: of Next.js's rules, its sources and its
// outputs alone, so that the loader's compile is the adapter's; of Rspack's, its `app` and what the
// bundler writes too.
function projectOf({ devApp, devSkip, out, root, src }) {
  return {
    out,
    projectDir: root,
    src,
    ...(devApp !== undefined && { app: devApp }),
    ...(devSkip !== undefined && { skip: devSkip }),
  };
}

// The module that stands in for `resourcePath`, given the options `withReactiveState` set.
function rewrite(resourcePath, { out, root, src }) {
  const file = path.resolve(root, resourcePath);
  const sources = path.resolve(root, src);
  const relative = path.relative(sources, file);
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative) ||
    !relative.endsWith(SUFFIX)
  ) {
    throw new Error(
      `${file} is not a component under ${sources}, where the compile reads them: move it there, or give withReactiveState the src it is under.`,
    );
  }
  const id = relative.slice(0, -SUFFIX.length).split(path.sep).join('/');
  const entry = path.resolve(root, out, `${id}.root.tsx`);
  return `export { default } from ${JSON.stringify(specifierOf(path.dirname(file), entry))};\n`;
}

// A path as an import names it: `/`-separated, and relative to where it is imported from.
function specifierOf(from, to) {
  const relative = path.relative(from, to).split(path.sep).join('/');
  return relative.startsWith('../') ? relative : `./${relative}`;
}

// Tells `context` each of `files` under `root`, whose change runs the loader again.
function told(context, root, files) {
  for (const file of files) {
    const relative = path.relative(root, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
    context.addDependency(file);
  }
}

// Tells `context` each path under `root` whose change may repair the refusal `error`, as
// `repairInputs` says of what its attempt observed.
function toldRefusal(context, root, error, repairInputs) {
  const inputs = error?.inputs;
  if (inputs === undefined) return;
  told(context, root, repairInputs(inputs));
}

// A loader is called with its context as `this`, as webpack's loader API calls it.
module.exports = function reactiveStateLoader() {
  // eslint-disable-next-line unicorn/no-this-outside-of-class -- see above
  return answerOf(this);
};
