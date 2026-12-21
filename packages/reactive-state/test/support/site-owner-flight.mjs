import assert from 'node:assert/strict';

import { lazyRow, pendingNode, viewFlight } from './view-flight.mjs';

const slot = process.argv[2] === 'fixed slot' ? pendingNode() : undefined;
const site = pendingNode();
const other = process.argv[2] === 'two sites' ? pendingNode() : undefined;
const part = {
  instance: 'board-instance',
  props: {},
  sites: {
    d0: { content: site.node, inputs: { selected: 'first' } },
    ...(other !== undefined && { d1: { content: other.node, inputs: { category: 'side' } } }),
  },
  slots: slot === undefined ? {} : { s0: slot.node },
  states: {
    selected: { value: 'first' },
    ...(other !== undefined && { category: { value: 'side' } }),
  },
};
await viewFlight('board', part, async ({ clientExport, model }) => {
  const [, section, , { children }] = await model('0');
  assert.equal(section, 'section');
  assert.equal(children.length, 2);
  const [heading, owner] = children;
  const [, tag, , headingProperties] = heading;
  assert.equal(tag, 'h2');
  assert.equal(headingProperties.children, 'Board');
  const [, ownerReference, , { part: initial }] = owner;
  assert.equal(await clientExport(ownerReference), 'default');
  assert.equal(initial.instance, part.instance);
  const siteRow = lazyRow(initial.sites.d0.content);
  const slotRow = slot === undefined ? undefined : lazyRow(initial.slots.s0);
  if (slotRow !== undefined) assert.notEqual(siteRow, slotRow);

  if (other !== undefined) {
    const otherRow = lazyRow(initial.sites.d1.content);
    assert.notEqual(siteRow, otherRow);
    other.resolve('other site is ready');
    assert.equal(await model(otherRow), 'other site is ready');
  }
  site.resolve('site content is ready');
  assert.equal(await model(siteRow), 'site content is ready');
  if (slot === undefined) return;
  slot.resolve('fixed content is ready');
  assert.equal(await model(slotRow), 'fixed content is ready');
});
