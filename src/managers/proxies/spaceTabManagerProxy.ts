// Sidebar-side client for SpaceTabManager - see shared/spaceTabManagerApi.ts.
// The sidebar never reads the grouping queue, so there is no mirror store
// here. The one broadcast it listens to is the tab-activation announcement,
// which useFollowActiveTab turns into scrolling.

import { ManagerId, callManager, subscribeToBroadcast, Remote } from './messageRouting';
import {
  CreatedTabs,
  NewTab,
  SPACE_TAB_TAB_ACTIVATED,
  SpaceTabManagerApi,
  TabActivated,
  TabPlacement,
} from '../shared/spaceTabManagerApi';

type TabActivatedListener = (activation: TabActivated) => void;

/**
 * Remote<SpaceTabManagerApi> plus onTabActivated, a listener registration
 * that can be undone. subscribeToBroadcast registers at most one handler per
 * action and never unsubscribes, which suits mirrors that live as long as the
 * page, but useFollowActiveTab adds and removes its handler as its follow mode
 * and window change. So the proxy subscribes once and forwards each
 * broadcast to whatever listeners are registered at the time.
 */
class SpaceTabManagerProxy implements Remote<SpaceTabManagerApi>
{
  #tabActivatedListeners = new Set<TabActivatedListener>();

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
