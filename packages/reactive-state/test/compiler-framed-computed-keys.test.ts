import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Reached helpers cannot publish source-known error frames through computed keys. */
describe('shared computed error selections', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    {
      name: 'ordinary dynamic data',
      source:
        'function frames(error: Record<string, string>, flag: boolean) { return error[flag ? "stack" : "name"]; }',
      invocation: 'frames({stack:"fixed",name:"data"}, true)',
      refused: false,
    },
    {
      name: 'shadowed Error type data',
      source:
        'type Error = {stack:string;name:string}; function frames(error: Error, flag: boolean) { return error[flag ? "stack" : "name"]; }',
      invocation: 'frames({stack:"fixed",name:"data"}, true)',
      refused: false,
    },
    {
      name: 'shadowed Error constructor data',
      source:
        'class Error { stack="fixed"; name="data"; } function frames(flag: boolean) { return new Error()[flag ? "stack" : "name"]; }',
      invocation: 'frames(true)',
      refused: false,
    },
    {
      name: 'nearer caught binding data',
      source:
        'function frames(flag: boolean) { try { JSON.parse("bad"); } catch(error) { { const error = {stack:"fixed",name:"data"}; return error[flag ? "stack" : "name"]; } } }',
      invocation: 'frames(true)',
      refused: false,
    },
    {
      name: 'constant safe name key',
      source: 'const key = "name"; function frames(error: Error) { return error[key]; }',
      invocation: 'frames(new Error("ours"))',
      refused: false,
    },
    {
      name: 'written safe literal key parameter',
      source: 'function frames(error: Error & {data:string}, key: "data") { return error[key]; }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}), "data")',
      refused: false,
    },
    {
      name: 'written safe literal union parameter',
      source:
        'function frames(error: Error & {data:string}, key: "data" | "name") { return error[key]; }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}), "data")',
      refused: false,
    },
    {
      name: 'safe conditional key names',
      source:
        'function frames(error: Error & {data:string}, flag: boolean) { return error[flag ? "data" : "name"]; }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}), true)',
      refused: false,
    },
    {
      name: 'written safe mutable key',
      source:
        'function frames(error: Error & {data:string}) { var key: "data" = "data"; return error[key]; }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}))',
      refused: false,
    },
    {
      name: 'constructed literal message',
      source: 'function frames() { return new Error("ours")["message"]; }',
      invocation: 'frames()',
      refused: false,
    },
    {
      name: 'constructed safe conditional words',
      source:
        'function frames(flag: boolean) { return new Error("ours")[flag ? "message" : "name"]; }',
      invocation: 'frames(true)',
      refused: false,
    },
    {
      name: 'constructed safe written key union',
      source: 'function frames(key: "message" | "name") { return new Error("ours")[key]; }',
      invocation: 'frames("message")',
      refused: false,
    },
    {
      name: 'constructed safe computed binding',
      source:
        'function frames(flag: boolean) { const {[flag ? "message" : "name"]: value} = new Error("ours"); return value; }',
      invocation: 'frames(true)',
      refused: false,
    },
    {
      name: 'nested ordinary data binding',
      source:
        'function frames(box: {error: {stack:string;name:string}}, key: "stack" | "name") { const {error: {[key]: value}} = box; return value; }',
      invocation: 'frames({error:{stack:"fixed",name:"data"}}, "stack")',
      refused: false,
    },
    {
      name: 'opaque receiver remains unclassified',
      source: 'function frames(error: any, key: string) { return error[key]; }',
      invocation: 'frames({stack:"fixed"}, "stack")',
      refused: false,
    },
    {
      name: 'written safe mutable reassignment',
      source:
        'function frames(error: Error & {data:string}) { let key: "data" | "name" = "name"; key = "data"; return error[key]; }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}))',
      refused: false,
    },
    {
      name: 'hoisted written safe key before initializer',
      source:
        'const key="stack"; function frames(error: Error & {data:string}) { const value = error[key]; { var key: "data" = "data"; } return value; }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}))',
      refused: false,
    },
    {
      name: 'written safe loop var key',
      source:
        'const key="stack"; function frames(error: Error & {data:string}) { for(var key: "data" = "data"; false;) {} return error[key]; }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}))',
      refused: false,
    },
    {
      name: 'written safe static block var key',
      source:
        'const key="stack"; function frames() { class Holder { static result=""; static { { var key: "data" = "data"; } const error: Error & {data:string} = Object.assign(new Error("ours"), {data:"fixed"}); Holder.result = error[key]; } } return Holder.result; }',
      invocation: 'frames()',
      refused: false,
    },
    {
      name: 'written safe inner let key shadow',
      source:
        'const key="stack"; function frames(error: Error) { let key: "name" = "name"; return error[key]; }',
      invocation: 'frames(new Error("ours"))',
      refused: false,
    },
    {
      name: 'written safe switch let key shadow',
      source:
        'const key="stack"; function frames(error: Error) { switch(true) { default: let key: "name" = "name"; return error[key]; } }',
      invocation: 'frames(new Error("ours"))',
      refused: false,
    },
    {
      name: 'Reflect ordinary data stack',
      source: 'function frames(value: {stack:string}) { return Reflect.get(value, "stack"); }',
      invocation: 'frames({stack:"fixed"})',
      refused: false,
    },
    {
      name: 'Reflect local own get implementation',
      source:
        'function frames(error: Error) { const Reflect={get(_value: unknown, key: string) {return key;}}; return Reflect.get(error, "stack"); }',
      invocation: 'frames(new Error("ours"))',
      refused: false,
    },
    {
      name: 'Reflect parameter own get implementation',
      source:
        'function frames(error: Error, Reflect: {get(value:unknown,key:string):string}) { return Reflect.get(error, "stack"); }',
      invocation: 'frames(new Error("ours"), {get(_value: unknown, key: string) {return key;}})',
      refused: false,
    },
    {
      name: 'Reflect local global object shadow',
      source:
        'function frames(error: Error) { const globalThis={Reflect:{get(_value: unknown, key: string) {return key;}}}; return globalThis.Reflect.get(error, "stack"); }',
      invocation: 'frames(new Error("ours"))',
      refused: false,
    },
    {
      name: 'Reflect source written error message',
      source: 'function frames() { return Reflect.get(new Error("ours"), "message"); }',
      invocation: 'frames()',
      refused: false,
    },
    {
      name: 'Reflect safe literal name',
      source: 'function frames(error: Error) { return Reflect.get(error, "name"); }',
      invocation: 'frames(new Error("ours"))',
      refused: false,
    },
    {
      name: 'Reflect safe written key union',
      source:
        'function frames(error: Error & {data:string}, key: "name" | "data") { return Reflect.get(error, key); }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}), "data")',
      refused: false,
    },
    {
      name: 'Reflect safe conditional key union',
      source:
        'function frames(error: Error & {data:string}, flag: boolean) { return Reflect.get(error, flag ? "name" : "data"); }',
      invocation: 'frames(Object.assign(new Error("ours"), {data:"fixed"}), true)',
      refused: false,
    },
    {
      name: 'Reflect shadowed Error data type',
      source:
        'type Error={stack:string}; function frames(error:Error) { return Reflect.get(error, "stack"); }',
      invocation: 'frames({stack:"fixed"})',
      refused: false,
    },
    {
      name: 'Reflect unrelated own get implementation',
      source:
        'function frames(error:Error) { const own={get(_value: unknown, key:string){return key;}}; return own.get(error, "stack"); }',
      invocation: 'frames(new Error("ours"))',
      refused: false,
    },
  ])('$name', async ({ source, invocation, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        source,
        `export function normalizeFilter(value: string): TodoFilter { return String(${invocation}).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all'; }`,
      ].join('\n'),
    });
    apps.push(app);
    const reasons = compile(app).refusals.map((refusal) => refusal.reason);
    const shared = expect.stringContaining('a shared module that answers otherwise');

    expect(reasons).toStrictEqual(refused ? [shared] : []);
  });
});
