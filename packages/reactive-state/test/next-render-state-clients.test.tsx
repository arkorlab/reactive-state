import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { type Elements, renderTree } from '../src/next/render.ts';
import type { RenderedClient } from '../src/program.ts';
import type { ClientPartProps } from '../src/react/state.ts';

type States = ClientPartProps['part']['states'];
type PropsAndStates = Pick<ClientPartProps['part'], 'props' | 'states'>;

function Row(input: ClientPartProps | { readonly states: States }): ReactNode {
  const states = 'states' in input ? input.states : input.part.states;
  return <output>{Object.keys(states).join(', ')}</output>;
}

function LabelledRow(input: ClientPartProps | PropsAndStates): ReactNode {
  const { props } = 'part' in input ? input.part : input;
  const id = props['id'];
  return <output>{typeof id === 'string' ? id : undefined}</output>;
}

function Replacement({ part }: ClientPartProps): ReactNode {
  return part.slots['s0'];
}

const ELEMENTS: Elements = { actions: {}, build: 'build', clients: { row: Row }, modules: {} };
const STATES: States = { done: { binding: 'binding', field: 'task:1:done', set: 'set-done' } };
const ROW: RenderedClient = {
  component: 'row',
  key: 'task-1',
  kind: 'client',
  part: { props: {}, slots: {}, states: STATES },
};

function rowElement<Props>(node: ReactNode): ReactElement<Props> {
  if (!isValidElement<Props>(node)) throw new Error('Expected a row.');
  return node;
}

describe('direct state inputs in the host', () => {
  it('hands the registered row its original key and state map', () => {
    const node = rowElement<{ readonly states: States }>(
      renderTree(ROW, { ...ELEMENTS, stateClients: { row: Row }, propsStateClients: { row: Row } }),
    );

    expect(node.type).toBe(Row);
    expect(node.key).toBe(ROW.key);
    expect(Object.keys(node.props)).toStrictEqual(['states']);
    expect(node.props.states).toBe(STATES);
    expect(renderToStaticMarkup(node)).toBe('<output>done</output>');
  });

  it('hands a row with retained props both original maps under its React key', () => {
    const props = { id: 'task', key: 'application-key', ref: 'application-ref', part: 'value' };
    const node = rowElement<PropsAndStates>(
      renderTree(
        { ...ROW, part: { ...ROW.part, props } },
        {
          ...ELEMENTS,
          clients: { row: LabelledRow },
          stateClients: { row: Row },
          propsStateClients: { row: LabelledRow },
        },
      ),
    );

    expect(node.type).toBe(LabelledRow);
    expect(node.key).toBe(ROW.key);
    expect(node.props).toStrictEqual({ props, states: STATES });
    expect(node.props.props).toBe(props);
    expect(node.props.states).toBe(STATES);
    expect(renderToStaticMarkup(node)).toBe('<output>task</output>');
  });

  const inherited = Object.create({ row: Row }) as Readonly<Record<string, typeof Row>>;

  it.each([
    { name: 'the legacy registry', elements: ELEMENTS, client: Row },
    {
      name: 'a replacement client',
      elements: {
        ...ELEMENTS,
        clients: { row: Replacement },
        stateClients: { row: Row },
        propsStateClients: { row: Row },
      },
      client: Replacement,
    },
    {
      name: 'a different ID',
      elements: { ...ELEMENTS, stateClients: { other: Row }, propsStateClients: { other: Row } },
      client: Row,
    },
    {
      name: 'an inherited ID',
      elements: { ...ELEMENTS, stateClients: inherited, propsStateClients: inherited },
      client: Row,
    },
  ])('renders the complete part for $name', ({ client, elements }) => {
    const source = {
      ...ROW.part,
      instance: 'row-1',
      props: { task: '1' },
      reads: ['filter'],
      sites: { d0: { inputs: { filter: 'open' }, content: 'filtered' } },
      slots: {
        s0: { children: ['slot'], key: null, kind: 'element', props: {}, type: 'span' },
      },
    } as const;
    const node = rowElement<ClientPartProps>(renderTree({ ...ROW, part: source }, elements));
    const { part } = node.props;

    expect(node.type).toBe(client);
    expect(node.key).toBe(ROW.key);
    expect(Object.keys(node.props)).toStrictEqual(['part']);
    expect(part).toMatchObject({
      instance: source.instance,
      props: source.props,
      reads: source.reads,
      sites: source.sites,
    });
    expect(part.states).toBe(STATES);
    expect(renderToStaticMarkup(part.slots['s0'])).toBe('<span>slot</span>');
  });

  it('requires the client to be registered in the public table', () => {
    const missing = {
      ...ELEMENTS,
      clients: {},
      stateClients: { row: Row },
      propsStateClients: { row: Row },
    };

    expect(() => renderTree(ROW, missing)).toThrow('no client component row');
  });
});
