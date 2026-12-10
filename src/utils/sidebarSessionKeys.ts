// Session storage keys the sidebar writes per window. Shared with background,
// which removes a window's keys when the window closes: the sidebar isn't
// running then, so it can't clean up after itself.

const SCROLL_TOP_PREFIX = 'scrollTop_';
const TAB_GROUP_EXPANDED_STATE_PREFIX = 'tabGroupExpandedState_';

export class SidebarSessionKeys
{
  /** Scroll position of one space's list in one window. */
  static scrollTop(windowId: number, spaceId: string): string
  {
    return `${SCROLL_TOP_PREFIX}${windowId}_${spaceId}`;
  }

  /** Which tab groups are expanded in one window's Tabs list. */
  static tabGroupExpandedState(windowId: number): string
  {
    return `${TAB_GROUP_EXPANDED_STATE_PREFIX}${windowId}`;
  }

  /** The keys among `keys` that belong to this window. */
  static keysForWindow(keys: readonly string[], windowId: number): string[]
  {
    const scrollTopPrefix = `${SCROLL_TOP_PREFIX}${windowId}_`;
    const expandedStateKey = SidebarSessionKeys.tabGroupExpandedState(windowId);
    return keys.filter(key => key === expandedStateKey || key.startsWith(scrollTopPrefix));
  }
}
