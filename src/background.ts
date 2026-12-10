import { fetchFaviconAsBase64, getFaviconUrl } from './utils/favicon';
import { MemoryUsageRecorder } from './utils/memoryUsageRecorder';
import { parseManagerActionId, RoutedManager } from './managers/proxies/messageRouting';
import { SpaceManager } from './managers/impl/spaceManager';
import { TabHistoryManager } from './managers/impl/tabHistoryManager';
import { LastAudibleTracker } from './managers/impl/lastAudibleTracker';
import { PinnedSitesManager } from './managers/impl/pinnedSitesManager';
import { TabAssociationManager } from './managers/impl/tabAssociationManager';
import { bookmarkItemKey } from './managers/shared/tabAssociationsApi';
import { SpaceTabManager } from './managers/impl/spaceTabManager';
import { toChromeColor } from './utils/groupColors';
import { SidebarSessionKeys } from './utils/sidebarSessionKeys';
import { backgroundTestHooks } from './managers/impl/backgroundTestHooks';
import {
  BACKGROUND_TEST_HOOK_ACTION,
  BackgroundTestHookRequest,
  BackgroundTestHookResponse,
} from './managers/shared/backgroundTestHooksApi';
import { DEV_TEST_RUN_COMMAND_ACTION, DevTestRunCommandReply } from './utils/devTestCommand';

// Set side panel to open when clicking the extension toolbar button
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// Feature flags
const ENABLE_AUTO_GROUP_NEW_TABS = false;

// =============================================================================
// TabGroupTracker - Manages active tab group (for auto-grouping feature)
// =============================================================================

class TabGroupTracker
{
  static STORAGE_KEY = 'bg_windowActiveGroups';

  #activeGroups = new Map<number, number>();  // windowId -> groupId

  getActiveGroup(windowId: number): number | undefined
  {
    return this.#activeGroups.get(windowId);
  }
  setActiveGroup(windowId: number, groupId: number): void
  {
    this.#activeGroups.set(windowId, groupId);
    this.#save();
  }

  // Saved straight away, so session storage no longer holds the window and a
  // service worker restart cannot load it back
  removeWindow(windowId: number): void
  {
    if (!this.#activeGroups.delete(windowId)) return;
    this.#save();
  }

  #save(): void
  {
    chrome.storage.session.set({
      [TabGroupTracker.STORAGE_KEY]: Array.from(this.#activeGroups.entries())
    });
  }

  async load(): Promise<void>
  {
    const result = await chrome.storage.session.get([TabGroupTracker.STORAGE_KEY]);
    if (result[TabGroupTracker.STORAGE_KEY])
    {
      for (const [key, value] of result[TabGroupTracker.STORAGE_KEY])
      {
        this.#activeGroups.set(key, value);
      }
    }
  }
}

// NewsVersionChecker - Fetches latest news version from GitHub (at most once/week)
// =============================================================================

class NewsVersionChecker
{
  static LATEST_VERSION_URL =
    'https://monemone-org.github.io/ChromeSideBar/public/latest.version';
  static STORAGE_KEY_VERSION = 'sidebar-news-latest-version';
  static STORAGE_KEY_CHECK_TIME = 'sidebar-last-news-check-time';
  static CHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 1 week

  #cachedVersion = 0;

  getCachedVersion(): number
  {
    return this.#cachedVersion;
  }

  async load(): Promise<void>
  {
    const result = await chrome.storage.local.get([NewsVersionChecker.STORAGE_KEY_VERSION]);
    const stored = parseInt(String(result[NewsVersionChecker.STORAGE_KEY_VERSION] ?? 0), 10);
    this.#cachedVersion = isNaN(stored) ? 0 : stored;
    await this.checkIfDue();
  }

  // Fetch from GitHub if enough time has passed since last check
  async checkIfDue(): Promise<void>
  {
    const result = await chrome.storage.local.get([NewsVersionChecker.STORAGE_KEY_CHECK_TIME]);
    const lastCheckTime = parseInt(String(result[NewsVersionChecker.STORAGE_KEY_CHECK_TIME] ?? 0), 10) || 0;
    if (Date.now() - lastCheckTime >= NewsVersionChecker.CHECK_INTERVAL_MS)
    {
      this.fetchLatestVersion();
    }
  }

  private async fetchLatestVersion(): Promise<void>
  {
    try
    {
      const res = await fetch(NewsVersionChecker.LATEST_VERSION_URL);
      if (!res.ok) return;

      const text = await res.text();
      const fetched = parseInt(text.trim(), 10);
      if (isNaN(fetched)) return;

      this.#cachedVersion = fetched;

      if (import.meta.env.DEV)
      {
        console.log(`[NewsVersionChecker] Fetched news version: ${fetched}`);
      }

      await chrome.storage.local.set({
        [NewsVersionChecker.STORAGE_KEY_VERSION]: fetched,
        [NewsVersionChecker.STORAGE_KEY_CHECK_TIME]: Date.now()
      });
    }
    catch
    {
      // Silently skip — try again next week
    }
  }
}

// =============================================================================
// Initialize trackers
// =============================================================================

// A renamed or recolored space retitles its Chrome group in every window.
// spaceTabManager is declared further down; this only runs on a rename, long
// after both exist.
const spaceManager = new SpaceManager({
  onSpaceRenamed: (before, after) =>
  {
    spaceTabManager.renameSpaceGroups(before.name, after.name, toChromeColor(after.color)).catch((error) =>
    {
      console.error('[SpaceManager] Failed to rename the space\'s groups:', error);
    });
  },
});
const groupTracker = new TabGroupTracker();
const pinnedSitesManager = new PinnedSitesManager();
// Keeps each tab's registered space in its backup entry, and registers it
// again when a restart restores the association. spaceTabManager, which owns
// the registry, is declared just below; these only run once events arrive,
// after both exist.
const tabAssociationManager: TabAssociationManager = new TabAssociationManager({
  getTabSpace: (windowId, tabId) => spaceTabManager.getTabSpace(windowId, tabId),
  registerTabSpace: (windowId, tabId, spaceId) => spaceTabManager.registerTab(windowId, tabId, spaceId),
});
// Owns which space each window shows, the tab-space registry, the grouping
// queue and the window/space/tab orchestration. Reaches the space list and the
// tab links through callbacks rather than holding those managers.
const spaceTabManager: SpaceTabManager = new SpaceTabManager({
  getSpaces: () => spaceManager.getSpaces(),
  isPinnedManagedTab: (windowId, tabId) => tabAssociationManager.isPinnedManagedTab(windowId, tabId),
  isBookmarkManagedTab: (windowId, tabId) => tabAssociationManager.isBookmarkManagedTab(windowId, tabId),
  deassociate: (windowId, tabId) => { tabAssociationManager.deassociate(windowId, tabId); },
  // Each registration is copied into the tab's association backup, so it
  // survives a restart, which empties the registry's session storage
  noteTabSpace: (windowId, tabId, spaceId) => tabAssociationManager.noteTabSpace(windowId, tabId, spaceId),
});
// Navigates through spaceTabManager, so it has to come after it
const historyManager = new TabHistoryManager(spaceTabManager);
// Reads the history manager's activation order, so it has to come after it.
const lastAudibleTracker = new LastAudibleTracker(historyManager);
const newsVersionChecker = new NewsVersionChecker();

// Promise that resolves when all state managers have loaded.
// Event handlers must await this before accessing state to prevent race conditions
// when the service worker restarts after being idle.
let stateReadyResolve: () => void;
const stateReady = new Promise<void>((resolve) =>
{
  stateReadyResolve = resolve;
  // Safety timeout - don't block forever if load fails
  setTimeout(resolve, 1000);
});

// Load persisted state
Promise.all([
  spaceManager.load(),
  historyManager.load(),
  groupTracker.load(),
  lastAudibleTracker.load(),
  pinnedSitesManager.load(),
  tabAssociationManager.load(),
  spaceTabManager.load(),
  newsVersionChecker.load()
]).then(() =>
{
  stateReadyResolve();
  tabAssociationManager.restoreFromBackup();
});

// =============================================================================
// Event Listeners
// =============================================================================

// Update tracked group when active tab changes + track history + switch to tab's Space
chrome.tabs.onActivated.addListener(async (activeInfo) =>
{
  // Wait for state to load (handles service worker restart)
  await stateReady;

  // Check for news updates (throttled to once per week)
  await newsVersionChecker.checkIfDue();

  const isNavigating = historyManager.isNavigating(activeInfo.windowId);

  // if (import.meta.env.DEV)
  // {
  //   console.log(`[onActivated] START tabId=${activeInfo.tabId}, isNavigating=${isNavigating}`);
  // }

  // Track tab history (skip if this activation was triggered by navigation)
  if (!isNavigating)
  {
    historyManager.push(activeInfo.windowId, activeInfo.tabId);
  }

  // Switch to the tab's space if following is on, and tell the sidebar
  await spaceTabManager.handleTabActivated(activeInfo.windowId, activeInfo.tabId);

  // Track tab group (for auto-grouping feature)
  if (ENABLE_AUTO_GROUP_NEW_TABS)
  {
    chrome.tabs.get(activeInfo.tabId, (tab) =>
    {
      if (tab && tab.groupId !== undefined)
      {
        groupTracker.setActiveGroup(activeInfo.windowId, tab.groupId);
      }
    });
  }
});

// Clean up history, last audible tracker, tab registry, and the tab's
// association when a tab is closed
chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) =>
{
  await stateReady;
  historyManager.remove(removeInfo.windowId, tabId);
  lastAudibleTracker.clearIfMatches(tabId);
  spaceTabManager.forgetTab(removeInfo.windowId, tabId);

  if (!removeInfo.isWindowClosing)
  {
    // Drops the session entry and its backup entry together. The sidebar used
    // to do the session half from its own onRemoved listener, which only ran
    // while it was open - background owns both halves now.
    tabAssociationManager.deassociate(removeInfo.windowId, tabId);

    // Any tab removal shifts indices of tabs after it
    await tabAssociationManager.refreshBackupIndices(removeInfo.windowId);
  }
});

// A tracked tab dragged into a different window is no longer this window's
// tab, so its association here goes. Background has the correct oldWindowId
// on the event; before this, the only onDetached listener lived in the sidebar
// and so did nothing while it was closed - see G2/A.6 in
// docs/test/issues/fixed/G2-association-survives-sidebar-closed.md.
chrome.tabs.onDetached.addListener(async (tabId, detachInfo) =>
{
  await stateReady;
  tabAssociationManager.deassociate(detachInfo.oldWindowId, tabId);

  // Removing a tab from the window shifts the indices of the tabs after it
  await tabAssociationManager.refreshBackupIndices(detachInfo.oldWindowId);
});

// A bookmark deleted outside the extension (chrome://bookmarks, or an import
// that replaces bookmarks) leaves its open tab behind. That tab becomes a
// regular, unassociated tab: the person deleted the bookmark, not the page.
// Without this the tab stayed associated and vanished from both lists in the
// sidebar - see G1 in docs/test/issues/fixed/G1-native-bookmark-delete-orphans-tab.md.
// The extension's own delete closes the tab first, so this finds nothing then.
chrome.bookmarks.onRemoved.addListener(async (_id, removeInfo) =>
{
  await stateReady;

  // A deleted folder takes everything under it, so collect every node in the
  // removed subtree, not just the one the event names
  const itemKeys = new Set<string>();
  const collect = (node: chrome.bookmarks.BookmarkTreeNode) =>
  {
    itemKeys.add(bookmarkItemKey(node.id));
    node.children?.forEach(collect);
  };
  collect(removeInfo.node);

  // Unlink each open tab of a removed bookmark, the same way the group-change
  // handler does when a tab leaves its bookmark's space
  for (const { windowId, tabId } of tabAssociationManager.findTabsForItemKeys(itemKeys))
  {
    spaceTabManager.unlinkTab(windowId, tabId);
  }
});

// Clean up in-memory maps, session keys and local backup when a window is closed
chrome.windows.onRemoved.addListener(async (windowId) =>
{
  await stateReady;

  // TODO: remove after testing
  if (import.meta.env.DEV)
  {
    console.log(`[onRemoved] cleaning up in-memory state for window=${windowId}`);
  }

  historyManager.removeWindow(windowId);
  groupTracker.removeWindow(windowId);
  spaceTabManager.removeWindow(windowId);
  await tabAssociationManager.removeWindow(windowId);

  // The sidebar's own per-window keys (scroll positions, expanded tab groups).
  // The sidebar isn't running once its window is gone, so it can't remove them.
  const sessionKeys = Object.keys(await chrome.storage.session.get(null));
  const sidebarKeys = SidebarSessionKeys.keysForWindow(sessionKeys, windowId);
  if (sidebarKeys.length > 0)
  {
    await chrome.storage.session.remove(sidebarKeys);
  }
});

// Update tab indices in local backup when any tab is moved.
// A single move shifts all tabs between fromIndex and toIndex, so we refresh
// all managed tabs in the window.
chrome.tabs.onMoved.addListener(async (_tabId, moveInfo) =>
{
  await stateReady;
  await tabAssociationManager.refreshBackupIndices(moveInfo.windowId);
});

// Favicon loading Scenario 5 — see docs/favicon-loading-strategy.md
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) =>
{
  await stateReady;
  if (changeInfo.audible === false)
  {
    lastAudibleTracker.setLastAudibleTabId(tabId);
  }

  // The url/groupId/favIconUrl handlers below all need the tab - fetch it once
  // and share it, instead of each handler independently re-fetching
  let tab: chrome.tabs.Tab | undefined;
  if (changeInfo.url !== undefined || changeInfo.groupId !== undefined || changeInfo.favIconUrl !== undefined)
  {
    try { tab = await chrome.tabs.get(tabId); }
    catch { /* tab may have been closed */ }
  }

  // Update URL in local backup when a managed tab navigates
  if (changeInfo.url && tab?.windowId)
  {
    try
    {
      await tabAssociationManager.noteTabNavigated(tab.windowId, tabId, changeInfo.url, tab.index);
    }
    catch { /* tab may have been closed */ }
  }

  // A bookmark tab that left its space, by leaving every group (G3) or by
  // joining another space's group (G4), becomes a regular tab
  if (changeInfo.groupId !== undefined && tab?.windowId)
  {
    try
    {
      await spaceTabManager.onTabGroupChanged(tab.windowId, tabId, changeInfo.groupId);
    }
    catch { /* tab may have been closed */ }
  }

  // Scenario 5: update pinned site favicon when Chrome reports a new favIconUrl
  if (changeInfo.favIconUrl && tab?.url)
  {
    try
    {
      let tabHostname: string;
      try { tabHostname = new URL(tab.url).hostname; }
      catch { return; }

      // Match by hostname, only sites without favicon and no custom icon/emoji.
      // PinnedSitesManager owns this list now, so this reads its in-memory copy
      // instead of storage, and hands back a patch instead of a whole rewritten
      // array - see Case 2 in the shared-storage decision doc.
      const matchingSites = pinnedSitesManager.getPinnedSites().filter(site =>
      {
        if (site.favicon || site.customIconName || site.emoji) return false;
        try { return new URL(site.url).hostname === tabHostname; }
        catch { return false; }
      });

      if (matchingSites.length > 0)
      {
        // Use Chrome's internal _favicon API instead of fetching favIconUrl directly.
        // This avoids CORS errors on private/local servers (e.g. homeassistant, proxmox).
        // Chrome has just cached the favicon (it just fired favIconUrl), so this will work.
        const favicon = await fetchFaviconAsBase64(getFaviconUrl(tab.url));
        if (favicon)
        {
          // No originId: this change started here, so every sidebar needs to
          // hear about it. The manager re-checks each pin's eligibility, since
          // the fetch above gave the user time to set an icon by hand.
          pinnedSitesManager.setFavicons(
            matchingSites.map(site => ({ id: site.id, favicon }))
          );

          if (import.meta.env.DEV)
          {
            console.log('[Background] updated favicon for pinned sites:',
              matchingSites.map(s => s.url));
          }
        }
      }
    }
    catch { /* tab may have been closed */ }
  }
});

// Add new tabs to active Space's Chrome group
chrome.tabs.onCreated.addListener(async (tab) =>
{
  if (!tab.id || !tab.windowId) return;

  // Tab is already in a group - leave it alone
  if (tab.groupId && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE)
  {
    return;
  }

  // Wait for state to load (handles service worker restart)
  await stateReady;

  // Ungrouped tab - queue for grouping
  // (SpaceTabManager checks whether it's a managed tab and ungroups it if needed)
  // Mone: we need to change tab's active space group in background.ts and not in Tablist,
  //       useTab or BookmarkTabContext because we need this to work even when the SideBar
  //       is hidden.
  //       e.g. user is in Space A. user hide side bar. user use Cmd+T to create new tab.
  //            new tab should be also under Space A.
  spaceTabManager.queueNewTab(tab);
});

// =============================================================================
// Message Handlers
// =============================================================================

// Every manager that owns messages, keyed by the managerId half of its action
// strings. Built once here so routing is an exact-match lookup rather than a
// prefix scan, where a managerId that happens to start another one's would
// take that manager's messages too.
const routedManagers = new Map<string, RoutedManager>();

// Registering the same managerId twice would silently give one manager's
// messages to the other, so fail at load instead of at runtime.
function registerManager(manager: RoutedManager): void
{
  if (routedManagers.has(manager.managerId))
  {
    throw new Error(`duplicate managerId "${manager.managerId}" - message routing would be ambiguous`);
  }
  routedManagers.set(manager.managerId, manager);
}

registerManager(spaceManager);
registerManager(historyManager);
registerManager(lastAudibleTracker);
registerManager(pinnedSitesManager);
registerManager(tabAssociationManager);
registerManager(spaceTabManager);

// =============================================================================
// DEV memory usage history (see utils/memoryUsageRecorder.ts)
// =============================================================================

// Background records the extension's storage use. The worker cannot keep a
// timer of its own (Chrome stops it when idle), so the sidebars' hourly timer
// wakes it with the recordMemoryUsage test hook - see
// hooks/useSidebarMemoryRecorder.ts and handleBackgroundTestHook below.

// Picked once per service worker start, for the getWorkerStartId test hook.
// Module scope, so it only changes when the worker really starts again.
const WORKER_START_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// Answers one DEV-only test hook message from the in-panel test runner - see
// managers/shared/backgroundTestHooksApi.ts.
async function handleBackgroundTestHook(request: BackgroundTestHookRequest): Promise<BackgroundTestHookResponse>
{
  try
  {
    switch (request.op)
    {
      case 'armGate':
        backgroundTestHooks.armGate(request.gate);
        return { ok: true };

      case 'waitForGate':
        return { ok: true, value: await backgroundTestHooks.waitForGate(request.gate, request.timeoutMs) };

      case 'releaseGate':
        backgroundTestHooks.releaseGate(request.gate);
        return { ok: true };

      case 'failNextCall':
        backgroundTestHooks.failNextCall(request.managerId, request.method);
        return { ok: true };

      case 'broadcast':
        // No listener is not an error here, same as every other broadcast
        await chrome.runtime.sendMessage(request.message).catch(() => {});
        return { ok: true };

      case 'forgetTabAssociationSession':
        // A restart empties all session storage, the tab-space registry too
        tabAssociationManager.forgetSessionForTest(request.windowId);
        spaceTabManager.forgetTabSpacesForTest(request.windowId);
        return { ok: true };

      case 'runTabAssociationRestore':
        await tabAssociationManager.restoreFromBackup();
        return { ok: true };

      case 'readTabAssociationBackup':
        return { ok: true, value: await tabAssociationManager.readBackupForTest(request.windowId) };

      case 'hasShortcutListener':
        return { ok: true, value: chrome.commands.onCommand.hasListeners() };

      case 'getWorkerStartId':
        return { ok: true, value: WORKER_START_ID };

      case 'recordMemoryUsage':
        if (request.onlyIfDue)
        {
          await MemoryUsageRecorder.recordIfDue({ kind: 'background' });
        }
        else
        {
          await MemoryUsageRecorder.recordNow({ kind: 'background' });
        }
        return { ok: true };

      case 'reset':
        backgroundTestHooks.reset();
        return { ok: true };
    }
  }
  catch (error)
  {
    return { ok: false, error: String(error) };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) =>
{
  // Test hooks only exist in a debug build, so a release build ignores them
  // like any other unknown message
  if (import.meta.env.DEV && message?.action === BACKGROUND_TEST_HOOK_ACTION)
  {
    (async () =>
    {
      await stateReady;
      sendResponse(await handleBackgroundTestHook(message.request as BackgroundTestHookRequest));
    })();
    return true;  // async response
  }

  // Every other message is manager-routed: anything shaped
  // "<Manager>_msg_<method>" belongs to exactly one manager.
  const routed = parseManagerActionId(message?.action);
  if (routed)
  {
    const manager = routedManagers.get(routed.managerId);
    if (!manager)
    {
      console.error(`[messageRouting] no manager registered for "${routed.managerId}"`);
      return;
    }

    // stateReady is awaited here, once, rather than in every manager method -
    // the service worker can be woken by any of these messages.
    (async () =>
    {
      await stateReady;
      try
      {
        if (import.meta.env.DEV)
        {
          backgroundTestHooks.throwIfFailureArmed(routed.managerId, routed.method);
        }

        sendResponse(await manager.dispatch(routed.method, message));
      }
      catch (error)
      {
        console.error(`[messageRouting] ${routed.managerId}.${routed.method} failed:`, error);
        sendResponse({ error: String(error) });
      }
    })();
    return true;  // async response
  }
});

// =============================================================================
// Keyboard Shortcuts
// =============================================================================

// The commands in public/manifest.json's "commands" block that handleCommand
// acts on (_execute_side_panel is handled by Chrome itself)
const SHORTCUT_COMMANDS = ['prev-used-tab', 'next-used-tab', 'open-space-navigator'] as const;
type ShortcutCommand = typeof SHORTCUT_COMMANDS[number];

function isShortcutCommand(command: unknown): command is ShortcutCommand
{
  return SHORTCUT_COMMANDS.includes(command as ShortcutCommand);
}

/**
 * What a keyboard shortcut does. Resolves once the command has finished,
 * including the history navigation, so a caller that awaits it can check the
 * result straight away.
 *
 * `windowId` is left out for a real key press, which acts on the active tab
 * of the current window exactly as before. The DEV-only test trigger below
 * passes the side panel's own window, because the panel under test is not
 * necessarily in the window Chrome considers current.
 *
 * Returns whether it acted: false for an unknown command, or when there is no
 * active tab to act from (no such window, or a window without tabs). A key
 * press ignores that, as it always has; the test trigger reports it.
 */
async function handleCommand(command: string, windowId?: number): Promise<boolean>
{
  await stateReady;

  const activeTabQuery: chrome.tabs.QueryInfo = windowId === undefined
    ? { active: true, currentWindow: true }
    : { active: true, windowId };

  // History Back/Forward: step the active tab's window through its tab history
  if (command === "prev-used-tab" || command === "next-used-tab")
  {
    const tabs = await chrome.tabs.query(activeTabQuery);
    if (tabs.length === 0) return false;
    const direction = command === "prev-used-tab" ? -1 : 1;
    await historyManager.navigate(tabs[0].windowId, direction);
    return true;
  }

  // Open Space Navigator as a focused popup window so it reliably receives keyboard input
  if (command === "open-space-navigator")
  {
    const tabs = await chrome.tabs.query(activeTabQuery);
    if (tabs.length === 0) return false;
    const targetWindowId = tabs[0].windowId;
    const win = await chrome.windows.get(targetWindowId);

    // Size the popup to fit all spaces without scrolling (capped at 480px content height).
    // Measured from SpaceNavigatorApp.tsx / SpaceList.tsx rendering (Tailwind defaults, 1rem = 16px):
    //   headerHeight = 37   ("Navigate to Space" row: py-2 padding 16 + text-sm line-height 20 + border-b 1)
    //   searchBoxHeight = 39 (search row: py-1.5 padding 12 + input py-1 padding 8
    //                         + input text-xs line-height 16 + input border 2 + border-b 1)
    //   listPadding = 8    (SpaceList's rows container: py-1 padding, top + bottom)
    //   rowHeight = 28     (each space row: h-7)
    const spaces = spaceManager.getSpaces();
    const itemCount = spaces.length + 1; // +1 for the "All" space
    const popupWidth = 300;
    const headerHeight = 37;
    const searchBoxHeight = 39;
    const listPadding = 8;
    const rowHeight = 28;
    const bottomPadding = 10;
    const contentHeight = headerHeight + searchBoxHeight + listPadding + itemCount * rowHeight + bottomPadding;
    const popupHeight = Math.min(contentHeight, 480) + 30; // +30 for OS title bar

    // Center the popup within the browser window
    const left = Math.round((win.left ?? 0) + ((win.width ?? 1200) - popupWidth) / 2);
    const top = Math.round((win.top ?? 0) + ((win.height ?? 800) - popupHeight) / 2);

    await chrome.windows.create({
      url: chrome.runtime.getURL(`navigator.html?windowId=${targetWindowId}`),
      type: 'popup',
      focused: true,
      width: popupWidth,
      height: popupHeight,
      left,
      top,
    });
    return true;
  }

  return false;
}

chrome.commands.onCommand.addListener((command) =>
{
  handleCommand(command).catch((error) =>
  {
    if (import.meta.env.DEV)
    {
      console.log(`[commands] "${command}" failed:`, error);
    }
  });
});

// DEV-only stand-in for pressing a shortcut, for the in-panel test runner
// (C.2c): an extension cannot press its own keys, so the runner sends this
// message and background runs the same handleCommand a key press reaches.
// That covers everything after Chrome dispatches the command. The key binding
// and the onCommand registration have their own checks in C.2c
// (assertCommandShortcutBound, assertShortcutListenerRegistered). Compiled out
// of release builds.
if (import.meta.env.DEV)
{
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) =>
  {
    if (message?.action !== DEV_TEST_RUN_COMMAND_ACTION) return;
    const reply = (r: DevTestRunCommandReply) => sendResponse(r);

    // Only the commands the manifest defines, acting on the window the test names
    if (!isShortcutCommand(message.command) || typeof message.windowId !== 'number')
    {
      reply({ error: `${DEV_TEST_RUN_COMMAND_ACTION}: expected one of [${SHORTCUT_COMMANDS.join(', ')}] and a numeric windowId, got command "${message.command}", windowId ${message.windowId}` });
      return;
    }

    // Reply only after the command has finished, so the test's next
    // assertion does not race the navigation
    handleCommand(message.command, message.windowId)
      .then((acted) => reply(acted
        ? { ok: true }
        : { error: `"${message.command}" did nothing: window ${message.windowId} has no active tab (or no longer exists)` }))
      .catch((error) => reply({ error: String(error) }));
    return true;  // async response
  });
}
