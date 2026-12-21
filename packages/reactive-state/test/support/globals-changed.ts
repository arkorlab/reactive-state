import { node } from '../fixtures/application.ts';

/**
 * The script that says what of the globals changed as the modules at `urls` loaded: of each global
 * that is an object or a function, and of its `prototype`, the members that are new, gone or of
 * another value. React is loaded before, which is no package read here.
 */
function changedScript(urls: readonly string[]): string {
  return `
import ${JSON.stringify(import.meta.resolve('react'))};
const owners = new Map([[globalThis, 'globalThis']]);
for (const name of Reflect.ownKeys(globalThis)) {
  const value = Reflect.getOwnPropertyDescriptor(globalThis, name).value;
  for (const [owner, label] of [[value, String(name)], [value?.prototype, String(name) + '.prototype']]) {
    const holds = typeof owner === 'function' || (typeof owner === 'object' && owner !== null);
    if (holds && !owners.has(owner)) owners.set(owner, label);
  }
}
const members = () => new Map([...owners].flatMap(([owner, label]) => Reflect.ownKeys(owner).map((key) => {
  const { get, set, value } = Reflect.getOwnPropertyDescriptor(owner, key);
  return [label + '.' + String(key), get ?? set ?? value];
})));
const before = members();
for (const url of ${JSON.stringify(urls)}) await import(url);
const after = members();
const names = new Set([...before.keys(), ...after.keys()]);
console.log(JSON.stringify([...names].filter((name) =>
  before.has(name) !== after.has(name) || !Object.is(before.get(name), after.get(name)))));
`;
}

/** What of the globals changed as the modules at `urls` loaded, in a Node of its own. */
export function changedBy(urls: readonly string[]): unknown {
  const run = node(changedScript(urls), import.meta.dirname);
  return run.stderr === '' ? JSON.parse(run.stdout) : run.stderr;
}
