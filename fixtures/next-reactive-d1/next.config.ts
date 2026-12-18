import { withReactiveState } from '@arkorlab/reactive-state/next/config';

/**
 * What this application says of itself: nothing is shared, and the repository's own agent notes
 * stand, as `next dev` writes none here: neither its rules nor, from 16.5, its upgrade reminders.
 */
export default withReactiveState(
  {
    agentRules: false,
    cacheComponents: true,
    experimental: { agentUpgrade: false },
    partialPrefetching: true,
  },
  { share: false },
);
