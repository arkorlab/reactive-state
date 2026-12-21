import { readFileSync } from 'node:fs';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import babel from '@babel/core';
import syntaxTypeScriptModule from '@babel/plugin-syntax-typescript';
import reactCompilerModule from 'babel-plugin-react-compiler';
/* eslint-enable perfectionist/sort-imports */

// Each file named after the mode on the command line, run through the React Compiler as an
// app's bundler runs it on a client module — of TypeScript's syntax, `.tsx` of JSX's too —
// in that mode (`infer`, `annotation`): what the compiler logged of the file, and whether it compiled
// anything of it, which it imports its runtime for. Printed as JSON.

// The packages are CommonJS: each plugin is its module's `default`.
const syntaxTypeScript = syntaxTypeScriptModule.default ?? syntaxTypeScriptModule;
const reactCompiler = reactCompilerModule.default ?? reactCompilerModule;

// What an event of the compiler's logger says, in words a suite can compare.
function summary(event) {
  const detail = event.detail ?? {};
  return {
    fnName: event.fnName,
    kind: event.kind,
    reason: String(detail.reason ?? detail.options?.reason ?? event.reason ?? event.data ?? ''),
  };
}

const [mode, ...files] = process.argv.slice(2);
const results = files.map((file) => {
  const events = [];
  const logger = {
    logEvent(_filename, event) {
      if (event.kind !== 'Timing') events.push(summary(event));
    },
  };
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- The suite names the files it wrote.
  const { code } = babel.transformSync(readFileSync(file, 'utf8'), {
    babelrc: false,
    configFile: false,
    filename: file,
    plugins: [
      [syntaxTypeScript, { isTSX: file.endsWith('.tsx') }],
      [reactCompiler, { compilationMode: mode, logger, panicThreshold: 'none' }],
    ],
    sourceType: 'module',
  });
  return {
    compiled: code.includes('react/compiler-runtime'),
    events,
    file,
  };
});
process.stdout.write(JSON.stringify(results));
