import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { withFlightRegistry } from './flight-registry.mjs';
import { inspectFlight } from './view-flight.mjs';

const source = pathToFileURL(process.cwd() + path.sep);
const part = { props: { access: 'authorized' }, slots: { s0: 'Commands' }, states: {} };

for (const component of ['interior', 'middle']) {
  await withFlightRegistry(
    source,
    component + '.client',
    true,
    async ({ clientModule, elements, renderTree }) => {
      const tree = renderTree({ component, key: 'panel', kind: 'client', part }, elements);
      await inspectFlight(tree, clientModule.href, component, async ({ clientExport, model }) => {
        const [, reference, key, properties] = await model('0');
        assert.equal(await clientExport(reference), 'default');
        assert.equal(key, 'panel');
        assert.deepEqual(properties, { part });
      });
    },
  );
}
