import { useCallback, useEffect, useRef } from 'react';
import { useSpacesContext } from '../contexts/SpacesContext';
import { useBookmarkTabsContext } from '../contexts/BookmarkTabsContext';
import { FollowActiveTabMode } from '../utils/followActiveTab';
import { scrollToBookmark, scrollToTab } from '../utils/scrollHelpers';
import { spaceTabManagerProxy } from '../managers/proxies/spaceTabManagerProxy';
import { TabActivated } from '../managers/shared/spaceTabManagerApi';

// Returns a function that scrolls the sidebar row for a tab into view,
// routing to the right list: Arc-style bookmark tabs render in BookmarkTree
// under data-bookmark-id, all other tabs render in TabList under data-tab-id.
export function useScrollToTabItem(): (tabId: number) => void
{
  const { getItemKeyForTab } = useBookmarkTabsContext();

  return useCallback((tabId: number) =>
  {
    const itemKey = getItemKeyForTab(tabId);
    if (itemKey && itemKey.startsWith('bookmark-'))
    {
      scrollToBookmark(itemKey.substring('bookmark-'.length));
    }
    else
    {
      scrollToTab(tabId);
    }
  }, [getItemKeyForTab]);
}

// Returns a function that scrolls the sidebar to the window's currently active
// tab without changing the space. Used for the one-time scroll on sidebar open,
// where switching space would override the space the user last chose.
export function useScrollToActiveTab(): () => void
{
  const { windowId } = useSpacesContext();
  const scrollToTabItem = useScrollToTabItem();

  return useCallback(() =>
  {
    if (!windowId) return;
    chrome.tabs.query({ active: true, windowId }, (tabs) =>
    {
      if (tabs[0]?.id !== undefined)
      {
        scrollToTabItem(tabs[0].id);
      }
    });
  }, [windowId, scrollToTabItem]);
}

// Returns a function that switches the sidebar to the active tab's space and
// scrolls the tab into view. Used by the "show active tab" toolbar button, so it
// works from any space and in any follow mode.
//
// Makes the same SpaceTabManager call the audio quick-jump and history
// navigation make; the scroll then arrives as an explicit tab-activation
// broadcast, so this does not scroll by hand.
export function useShowActiveTab(): () => void
{
  const { windowId } = useSpacesContext();

  return useCallback(() =>
  {
    if (!windowId) return;
    chrome.tabs.query({ active: true, windowId }, (tabs) =>
    {
      const tabId = tabs[0]?.id;
      if (tabId === undefined) return;

      spaceTabManagerProxy.setActiveTabAndSpace(tabId).catch(() =>
      {
        // The tab may have closed, or background may be restarting - nothing
        // useful to do
      });
    });
  }, [windowId]);
}

// Implements the "Follow active tab" setting, and owns all auto-scrolling.
// SpaceTabManager announces each tab activation (spaceTabManagerProxy's
// onTabActivated), saying whether the activation switched the sidebar's space,
// and whether the user asked for it directly.
//
// Explicit activations (history navigation and its keyboard shortcuts, audio
// quick-jump, "show active tab" button) always scroll. For passive ones, where
// Chrome switched tabs on its own, the mode decides:
// - 'space-and-scroll': scroll on every activation
// - 'space': scroll only when the activation switched the space
// - 'off': never scroll
// Space switching itself is handled by SpaceTabManager in background.
export function useFollowActiveTab(mode: FollowActiveTabMode): void
{
  const { windowId } = useSpacesContext();
  const { isInitialized } = useBookmarkTabsContext();
  const scrollToTabItem = useScrollToTabItem();
  const scrollToActiveTab = useScrollToActiveTab();

  // Scroll on tab activation. Registered in every mode, including 'off',
  // because explicit activations must still scroll.
  useEffect(() =>
  {
    if (!windowId) return;

    const handleActivation = (activation: TabActivated) =>
    {
      if (activation.windowId !== windowId) return;

      // The mode governs passive activations only; anything the user asked for
      // directly (history navigation, audio jump, toolbar button) always scrolls
      const shouldScroll = activation.explicit
        || mode === 'space-and-scroll'
        || (mode === 'space' && activation.spaceSwitched);

      if (shouldScroll)
      {
        scrollToTabItem(activation.tabId);
      }
    };

    return spaceTabManagerProxy.onTabActivated(handleActivation);
  }, [mode, windowId, scrollToTabItem]);

  // Scroll to the active tab once when the sidebar opens. Waits for the
  // bookmark-tab associations to load so the scroll routes correctly.
  const didInitialScrollRef = useRef(false);
  useEffect(() =>
  {
    if (mode === 'off' || !windowId || !isInitialized) return;
    if (didInitialScrollRef.current) return;
    didInitialScrollRef.current = true;
    scrollToActiveTab();
  }, [mode, windowId, isInitialized, scrollToActiveTab]);
}
