import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { application, source } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CONTEXT = 'interface Context { prefix: string }';
const SETTINGS = 'components/publication-settings.reactive.tsx';
const CASES = [
  {
    name: 'named async function receiver',
    source:
      'export async function save(this: Context, value: string) { return this.prefix + value; }',
    refused: true,
  },
  {
    name: 'named synchronous function receiver',
    source: 'export function save(this: Context, value: string) { return this.prefix + value; }',
    refused: true,
  },
  {
    name: 'generic function receiver',
    source:
      'export async function save<T extends string>(this: Context, value: T) { return this.prefix + value; }',
    refused: true,
  },
  {
    name: 'named default function receiver',
    source:
      'export default async function save(this: Context, value: string) { return this.prefix + value; }',
    default: true,
    refused: true,
  },
  {
    name: 'anonymous default function receiver',
    source:
      'export default async function (this: Context, value: string) { return this.prefix + value; }',
    default: true,
    refused: true,
  },
  {
    name: 'existing callable receiver refusal',
    source:
      'export const save: { (this: Context, value: string): Promise<string> } = async function(this: Context, value: string) { return this.prefix + value; };',
    refused: true,
  },
  {
    name: 'ordinary async function',
    source: 'export async function save(value: string) { return value; }',
    refused: false,
  },
  {
    name: 'ordinary synchronous function',
    source: 'export function save(value: string) { return value; }',
    refused: false,
  },
  {
    name: 'ordinary generic function',
    source: 'export async function save<T extends string>(value: T) { return value; }',
    refused: false,
  },
  {
    name: 'lexical arrow this is not a receiver parameter',
    source: 'export const save = async (value: string) => { void this; return value; };',
    refused: false,
  },
  {
    name: 'a local helper retains its receiver',
    source:
      'function helper(this: Context, value: string) { return this.prefix + value; } export async function save(value: string) { return helper.call({ prefix: "fixed" }, value); }',
    refused: false,
  },
  {
    name: 'ordinary callable overloads',
    source:
      'export const save: { (value: string): Promise<string>; (value: number): Promise<number> } = async (value: string | number) => value as never;',
    argument: '1',
    refused: false,
  },
  {
    name: 'ordinary named reexport',
    source: "export { save } from './receiver-source';",
    refused: false,
  },
] as const;

describe('written receivers on server operation declarations', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const imported =
      'default' in item
        ? "import save from '@/actions/receiver';"
        : "import { save } from '@/actions/receiver';";
    const argument = 'argument' in item ? item.argument : 'projectId';
    const settings = `${imported}\n${await source(SETTINGS)}`.replace(
      '<h2>公開設定</h2>',
      () =>
        `<h2>公開設定</h2><button onClick={() => void save.call({ prefix: 'fixed' }, ${argument})}>save</button>`,
    );
    const app = await application({
      'actions/receiver.ts': `'use server';\n${item.source.includes('Context') ? CONTEXT : ''}\n${item.source}`,
      'actions/receiver-source.ts': 'export async function save(value: string) { return value; }',
      [SETTINGS]: settings,
    });
    apps.push(app);
    const compiled = compile(app);

    const reasons = compiled.refusals.map((refusal) => refusal.reason);

    expect(reasons).toHaveLength(Number(item.refused));
    expect(reasons.some((reason) => reason.includes('written receiver'))).toBe(item.refused);

    expect(
      compiled.outputs.get(path.join(app.out, 'actions/receiver.ts'))?.includes('operate(') ??
        false,
    ).toBe(!item.refused);
  });
});
