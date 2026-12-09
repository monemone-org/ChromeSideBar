import { useSyncExternalStore } from 'react';
import { spaceTabManagerProxy } from '../managers/proxies/spaceTabManagerProxy';
import { SpaceWindowState } from '../utils/spaceMessages';

/**
 * Reads the current window's SpaceWindowState from spaceTabManagerProxy's
 * mirror. Re-renders on both this window's own writes (applied
 * optimistically, then confirmed by the ack) and the manager's "changed"
 * broadcasts for this window.
 */
export function useSpaceWindowState(): SpaceWindowState
{
  return useSyncExternalStore(
    spaceTabManagerProxy.store.subscribe,
    spaceTabManagerProxy.store.getSnapshot
  );
}
