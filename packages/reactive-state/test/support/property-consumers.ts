import { componentRef, moduleRef, type ComponentProgram } from '../../src/program.ts';
import type { RouteRegistration } from '../../src/routing.ts';
import { BUILD, program } from './todo-app/build.ts';

const RECORD = { title: 'visible title', metadata: 'retained by the full consumer' };
const CARD = 'property-card';
const CHILD = 'property-child';
export const PROPERTY_ROOT = { build: BUILD, component: 'property-root', props: {} };

export const propertyRoute: RouteRegistration = {
  blocking: false,
  middleware: [],
  page: 'property/page.tsx',
  params: [],
  props: {},
  root: PROPERTY_ROOT.component,
  route: '/property',
  shared: false,
};

export const propertyPrograms: readonly ComponentProgram[] = [
  {
    ...program(PROPERTY_ROOT.component, (_props, $) =>
      $.h(moduleRef('react', 'Suspense'), { fallback: 'loading' }, $.h(componentRef(CHILD), {})),
    ),
    propertyReads: {
      clients: { [CHILD]: { row: [['title']] } },
      modules: { [`${CARD}#default`]: { rows: [[null, 'title']] } },
    },
  },
  program(CHILD, (_props, $) => {
    return $.client({
      props: { row: RECORD },
      slots: {
        header: $.h(moduleRef(CARD, 'default'), {
          rows: [{ title: RECORD.title, metadata: 'visible to the slot owner' }, null],
        }),
      },
      states: { local: { label: 'full state' } },
    });
  }),
];
