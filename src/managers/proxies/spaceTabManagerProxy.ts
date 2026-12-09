// Sidebar-side client for SpaceTabManager - see shared/spaceTabManagerApi.ts.
//
// It mirrors one window's active space, which the sidebar both reads and is
// broadcast to: see docs/decisions/2026-07-30-shared-storage-multiple-writers.md,
// section 5 ("The mirror is a plain store, not React state"). The other
// broadcast it listens to is the tab-activation announcement, which
// useFollowActiveTab turns into scrolling. The grouping queue and the
// tab-space registry are never read from the sidebar, so they have no mirror.

import { ManagerId, callManager, subscribeToBroadcast, Remote } from './messageRouting';
import { MirrorStore, ReadableStore } from '../../stores/mirrorStore';
import { SpaceWindowState, DEFAULT_WINDOW_STATE } from '../../utils/spaceMessages';
import {
  CreatedTabs,
  NewTab,
  SPACE_TAB_STATE_CHANGED,
  SPACE_TAB_TAB_ACTIVATED,
  SpaceTabManagerApi,
  TabActivated,
  TabPlacement,
} from '../shared/spaceTabManagerApi';

type TabActivatedListener = (activation: TabActivated) => void;

/**
 * Remote<SpaceTabManagerApi> plus the pieces the manager has no equivalent
 * for: the local mirror of one window's state, a way to bind this context to
 * that window, and onTabActivated.
 *
 * onTabActivated is a listener registration that can be undone.
 * subscribeToBroadcast registers at most one handler per action and never
 * unsubscribes, which suits the mirror, but useFollowActiveTab adds and
 * removes its handler as its follow mode and window change. So the proxy
 * subscribes once and forwards each broadcast to whatever listeners are
 * registered at the time.
 */
class SpaceTabManagerProxy implements Remote<SpaceTabManagerApi>
{
  #tabActivatedListeners = new Set<TabActivatedListener>();

  // This context's mirror of one window's SpaceWindowState. Private so every
  // write goes through #applyState; consumers read it via the store getter.
  #mirror = new MirrorStore<SpaceWindowState>(DEFAULT_WINDOW_STATE);

  // The window this context mirrors, set by mirrorWindow(). Broadcasts for
  // any other window are ignored - state is per-window, so mirroring more
  // than one here would mean the store no longer names a single value.
  #mirroredWindowId: number | undefined;

  /** Read-only handle on the mirror, for useSyncExternalStore. */
  get store(): ReadableStore<SpaceWindowState>
  {
    return this.#mirror.store;
  }

  /**
   * Records which window this context mirrors, subscribes to the manager's
   * state broadcasts, then fills the store with the window's current state.
   * Called by the sidebar at mount. SpaceNavigatorApp does NOT call this -
   * it's a short-lived page that only calls getState/setActiveSpace and uses
   * the return values directly, so it needs no mirror and pays for no
   * listener.
   *
   * Safe to call more than once: React StrictMode double-invokes the mount
   * effect in dev, and subscribeToBroadcast ignores the second registration.
   *
   * Every broadcast about the mirrored window is applied, our own echo
   * included - each one carries the window's whole resulting state, so the
   * latest to arrive is the truth.
   */
  async mirrorWindow(windowId: number): Promise<void>
  {
    this.#mirroredWindowId = windowId;

    subscribeToBroadcast(SPACE_TAB_STATE_CHANGED, (message) =>
    {
      this.#applyState(message.windowId as number, message.state as SpaceWindowState);
    });

    this.#applyState(windowId, await this.getState(windowId));
  }

  /**
   * The single writer of the mirror. Drops states for any window but the
   * mirrored one; the MirrorStore drops states that match what it already
   * holds, so a no-op write doesn't re-render every consumer.
   */
  #applyState(windowId: number, state: SpaceWindowState): void
  {
    if (windowId !== this.#mirroredWindowId) return;

    this.#mirror.set(state);
  }

  async getState(windowId: number): Promise<SpaceWindowState>
  {
    return await callManager<SpaceWindowState>(ManagerId.SPACE_TAB, 'getState', { windowId });
  }

  /**
   * Switches the window's active space.
   *
   * The mirror is updated before the message goes out, so the UI responds
   * without waiting for a round trip and a read on the next line sees the
   * write. The ack is NOT applied to the mirror: the broadcast the same
   * switch causes does that, in order with every other broadcast.
   *
   * The promise still resolves with the manager's reply, for callers that
   * need the switch to have actually landed - SpaceNavigatorApp waits on it
   * before closing itself. Callers that just want the UI updated can ignore
   * it.
   */
  async setActiveSpace(windowId: number, spaceId: string): Promise<SpaceWindowState>
  {
    this.#applyState(windowId, { ...this.#mirror.snapshot, activeSpaceId: spaceId });

    try
    {
      return await callManager<SpaceWindowState>(ManagerId.SPACE_TAB, 'setActiveSpace', { windowId, spaceId });
    }
    catch (error)
    {
      // The optimistic write above is now showing a switch that never
      // happened. Ask background what the truth is rather than rolling back
      // to a remembered value, which could undo a LATER switch that did
      // succeed. A failed resync means the worker is gone and this page is
      // about to be torn down anyway, so there is nothing further to do.
      console.error('[spaceTabManagerProxy] setActiveSpace failed, resyncing:', error);
      this.getState(windowId)
        .then((state) => this.#applyState(windowId, state))
        .catch(() => {});
      throw error;
    }
  }

  async createTabs(windowId: number, tabs: NewTab[], placement: TabPlacement): Promise<CreatedTabs>
  {
    return await callManager<CreatedTabs>(ManagerId.SPACE_TAB, 'createTabs', { windowId, tabs, placement });
  }

  async assignTabToSpace(windowId: number, tabId: number, spaceId: string): Promise<void>
  {
    await callManager<void>(ManagerId.SPACE_TAB, 'assignTabToSpace', { windowId, tabId, spaceId });
  }

  async requestGrouping(windowId: number, tabId: number): Promise<void>
  {
    await callManager<void>(ManagerId.SPACE_TAB, 'requestGrouping', { windowId, tabId });
  }

  async registerTab(windowId: number, tabId: number, spaceId: string): Promise<void>
  {
    await callManager<void>(ManagerId.SPACE_TAB, 'registerTab', { windowId, tabId, spaceId });
  }

  async setActiveTabAndSpace(tabId: number): Promise<void>
  {
    await callManager<void>(ManagerId.SPACE_TAB, 'setActiveTabAndSpace', { tabId });
  }

  /** Calls listener for every tab activation in any window. Returns the function that removes it again. */
  onTabActivated(listener: TabActivatedListener): () => void
  {
    // Subscribed on first use, so a context that never listens is not woken
    // for these broadcasts
    subscribeToBroadcast(SPACE_TAB_TAB_ACTIVATED, (message) =>
    {
      const activation = message as unknown as TabActivated;

      // Each listener registered right now gets the activation
      for (const each of this.#tabActivatedListeners)
      {
        each(activation);
      }
    });

    this.#tabActivatedListeners.add(listener);
    return () =>
    {
      this.#tabActivatedListeners.delete(listener);
    };
  }
}

export const spaceTabManagerProxy = new SpaceTabManagerProxy();
