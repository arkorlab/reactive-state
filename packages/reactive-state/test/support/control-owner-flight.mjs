import assert from 'node:assert/strict';

import { lazyRow, pendingNode, viewFlight } from './view-flight.mjs';

const scenario = process.argv[2];
if (scenario === 'fixed') {
  const slot = pendingNode();
  const part = { props: {}, slots: { s0: slot.node }, states: {} };
  await viewFlight('controls', part, async ({ clientExport, model }) => {
    const [, section, , { children }] = await model('0');
    assert.equal(section, 'section');
    const [button, footer] = children;
    const [, reference, , properties] = button;
    assert.deepEqual(properties, {});
    assert.equal(await clientExport(reference), 'default');
    assert.equal(footer[1], 'footer');
    const pending = lazyRow(footer[3].children);
    slot.resolve('commands ready');
    assert.equal(await model(pending), 'commands ready');
  });
} else if (scenario === 'single' || scenario === 'single-fixed') {
  const slot = scenario === 'single-fixed' ? pendingNode() : undefined;
  const part = {
    props: { initialSize: 2, title: 'Size' },
    slots: slot === undefined ? {} : { s0: slot.node },
    states: {},
  };
  await viewFlight('controls', part, async ({ clientExport, model }) => {
    const [, section, , { children }] = await model('0');
    assert.equal(section, 'section');
    const [heading, button, footer] = children;
    assert.equal(heading[3].children, 'Size');
    assert.equal(await clientExport(button[1]), 'default');
    assert.deepEqual(button[3], { p0: 2 });
    if (slot === undefined) return;
    assert.equal(footer[1], 'footer');
    const pending = lazyRow(footer[3].children);
    slot.resolve('commands ready');
    assert.equal(await model(pending), 'commands ready');
  });
} else {
  assert.ok(scenario === 'literal' || scenario === 'prop');
  const names = ['FirstControl', 'SecondControl', 'Control3'];
  const part = { props: scenario === 'prop' ? { initialSize: 100 } : {}, slots: {}, states: {} };
  await viewFlight(
    'controls',
    part,
    async ({ clientExport, model }) => {
      const [, main, , { children }] = await model('0');
      assert.equal(main, 'main');
      const [, section, , footer] = children;
      const [size, , contrast] = section[3].children;
      const owners = [size, contrast, footer].map((wrapper) => wrapper[3].children);
      assert.deepEqual(
        owners.map((owner) => owner[3]),
        [scenario === 'prop' ? { p0: 100 } : {}, {}, {}],
      );
      const imported = [];
      for (const owner of owners) imported.push(await clientExport(owner[1]));
      assert.deepEqual(imported, names);
    },
    names,
  );
}
