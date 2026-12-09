// SpaceTabManager - which space a window shows, which space a tab belongs to,
// and putting tabs into their space's Chrome group.
//
// Background-side implementation of shared/spaceTabManagerApi.ts. The sidebar
// reaches it through proxies/spaceTabManagerProxy.ts; the routing vocabulary
// is in proxies/messageRouting.ts.
//
// It owns the grouping queue that used to live in background.ts, and is the
// one writer of a new tab's group: background's chrome.tabs.onCreated
// listener feeds it through queueNewTab, and a tab the sidebar wants
// somewhere specific is created here too, through createTabs, so the two can
// no longer race - see docs/decisions/2026-11-23-new-tab-grouping-two-writers.md.
//
// It also owns the orchestration that used to be functions in background.ts:
// resolving a tab's space (getSpaceForTab), activating a tab and switching to
// its space (setActiveTabAndSpace), following the active tab
// (handleTabActivated), and unlinking a bookmark tab that leaves its space
// (onTabGroupChanged).
//
// It owns two internal stores: WindowActiveSpaces, which space each window
// shows, and TabSpaceRegistry, each bookmark tab's home space. The sidebar
// mirrors a window's active space through spaceTabManagerProxy. See
// docs/decisions/2026-09-22-space-tab-manager.md.

import { ManagerId, RoutedManager } from '../proxies/messageRouting';
import {
  CreatedTabs,
  NewTab,
  SPACE_TAB_STATE_CHANGED,
  SPACE_TAB_TAB_ACTIVATED,
  SpaceTabManagerApi,
  TabActivated,
  TabPlacement,
} from '../shared/spaceTabManagerApi';
import { TestGateName } from '../shared/backgroundTestHooksApi';
import { backgroundTestHooks } from './backgroundTestHooks';
import { Space, SpaceWindowState } from '../../utils/spaceMessages';
import { toChromeColor } from '../../utils/groupColors';
import { FOLLOW_ACTIVE_TAB_KEY, parseFollowActiveTabMode } from '../../utils/followActiveTab';
import { TabSpaceRegistry } from './tabSpaceRegistry';
import { WindowActiveSpaces } from './windowActiveSpaces';

// Workaround: chrome.tabGroups.update() sets title/color internally but
// chrome.tabGroups.query() returns stale data until manual collapse/expand.
// See https://github.com/brave/brave-browser/issues/52949
const ISSUE_52949_WORKAROUND = true;

/**
 * What this manager reads from the managers that stay separate: the space
 * list and the tab links. Passed in as callbacks, so this class holds no
 * references to SpaceManager or TabAssociationManager.
 */
export interface SpaceTabDeps
{
  getSpaces(): readonly Space[];
  isPinnedManagedTab(windowId: number, tabId: number): boolean;
  isBookmarkManagedTab(windowId: number, tabId: number): boolean;
  // Break a tab's bookmark link, leaving the tab open as a regular tab
  deassociate(windowId: number, tabId: number): void;
  // A tab was registered to a space: record it in the tab's association
  // backup, so the startup restore can register it again (G4)
  noteTabSpace(windowId: number, tabId: number, spaceId: string): void;
}

/** One request to put an existing tab into a space's group. */
interface GroupingRequest
{
  tabId: number;
  windowId: number;
  spaceId: string;  // Target space, captured when the request is queued
  force: boolean;   // Move even if already in a different group (see assignTabToSpace)
  // Queued by chrome.tabs.onCreated for a tab that has just appeared. Such a
  // request is dropped when a createTabs job has already placed the tab.
  fromCreation: boolean;
}

/**
 * Runs background's tab-grouping work one job at a time, so tabs that open
 * quickly one after another do not interfere with each other, and so a
 * createTabs job finishes placing its tabs before the onCreated requests for
 * those same tabs run.
 */
class GroupingQueue
{
  #jobs: Array<() => Promise<void>> = [];
  #running = false;

  /** Adds a job to the end of the queue and resolves with its result once it has run. */
  run<T>(job: () => Promise<T>): Promise<T>
  {
    return new Promise<T>((resolve, reject) =>
    {
      this.#jobs.push(async () =>
      {
        try
        {
          resolve(await job());
        }
        catch (error)
        {
          reject(error);
        }
      });
      void this.#drain();
    });
  }

  async #drain(): Promise<void>
  {
    if (this.#running) return;  // Already draining, new jobs will be picked up
    this.#running = true;

    try
    {
      // One job at a time, in the order they were added
      while (this.#jobs.length > 0)
      {
        await this.#jobs.shift()!();
      }
    }
    finally
    {
      this.#running = false;
    }
  }
}

/**
 * The tabs a createTabs job has already put where they belong, so the
 * onCreated request for each of them leaves it alone. A plain "does it have a
 * group?" check is not enough: a job can leave a tab ungrouped on purpose.
 */
class PlacedTabs
{
  #tabIds = new Set<number>();

  add(tabId: number): void
  {
    this.#tabIds.add(tabId);
  }

  /** Whether a job placed this tab. Answers once: the entry is removed. */
  take(tabId: number): boolean
  {
    return this.#tabIds.delete(tabId);
  }

  forget(tabId: number): void
  {
    this.#tabIds.delete(tabId);
  }
}

/** Finds a space's Chrome group in a window by its title. */
async function findGroupByName(windowId: number, name: string): Promise<number | undefined>
{
  const groups = await chrome.tabGroups.query({ windowId, title: name });
  return groups[0]?.id;
}

/** Whether a Chrome group still exists. Chrome deletes a group once its last tab leaves. */
async function groupExists(groupId: number): Promise<boolean>
{
  try
  {
    await chrome.tabGroups.get(groupId);
    return true;
  }
  catch
  {
    return false;
  }
}

/** Creates a group holding these tabs and gives it a title and color. */
async function createGroup(
  windowId: number,
  tabIds: number[],
  title: string,
  color: chrome.tabGroups.ColorEnum
): Promise<number>
{
  const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
  await chrome.tabGroups.update(groupId, { title, color });

  if (ISSUE_52949_WORKAROUND)
  {
    // Send correct group details directly - query() returns stale data for new groups
    chrome.runtime.sendMessage({
      type: 'TAB_GROUP_TITLE_SET',
      groupId,
      title,
      color,
      windowId,
    }).catch(() => {});
  }

  return groupId;
}

export class SpaceTabManager implements RoutedManager, SpaceTabManagerApi
{
  readonly managerId = ManagerId.SPACE_TAB;

  #deps: SpaceTabDeps;
  #queue = new GroupingQueue();
  #placedTabs = new PlacedTabs();
  // window -> tab -> registered space
  #registry: TabSpaceRegistry;
  // window -> active space ('all' when it shows every tab)
  #windowStates = new WindowActiveSpaces();

  constructor(deps: SpaceTabDeps)
  {
    this.#deps = deps;
    this.#registry = new TabSpaceRegistry({
      onRegistered: (windowId, tabId, spaceId) => deps.noteTabSpace(windowId, tabId, spaceId),
    });
  }

  /** See RoutedManager.dispatch. */
  async dispatch(method: string, message: Record<string, unknown>): Promise<unknown>
  {
    switch (method)
    {
      case 'createTabs':
        return this.createTabs(
          message.windowId as number,
          message.tabs as NewTab[],
          message.placement as TabPlacement
        );

      case 'assignTabToSpace':
        this.assignTabToSpace(message.windowId as number, message.tabId as number, message.spaceId as string);
        return undefined;

      case 'requestGrouping':
        this.requestGrouping(message.windowId as number, message.tabId as number);
        return undefined;

      case 'getState':
        return this.getState(message.windowId as number);

      case 'setActiveSpace':
        return this.setActiveSpace(
          message.windowId as number,
          message.spaceId as string,
          message.senderId as string | undefined
        );

      case 'registerTab':
        this.registerTab(message.windowId as number, message.tabId as number, message.spaceId as string);
        return undefined;

      case 'setActiveTabAndSpace':
        // Awaited, so the proxy's promise settles once the tab is active, and
        // a failure reaches the caller as a rejection
        await this.setActiveTabAndSpace(message.tabId as number);
        return undefined;

      default:
        throw new Error(`${this.managerId}: unknown method "${method}"`);
    }
  }

  // ---------------------------------------------------------------------------
  // SpaceTabManagerApi - what the sidebar can call
  // ---------------------------------------------------------------------------

  createTabs(windowId: number, tabs: NewTab[], placement: TabPlacement): Promise<CreatedTabs>
  {
    return this.#queue.run(() => this.#createAndPlace(windowId, tabs, placement));
  }

  /**
   * A forced request: the caller knows the correct space, for example a
   * bookmark moved to another space and its tab has to follow it, so the tab
   * moves even when it is already in a different group.
   */
  assignTabToSpace(windowId: number, tabId: number, spaceId: string): void
  {
    this.#queueRequest({ tabId, windowId, spaceId, force: true, fromCreation: false });
  }

  /**
   * Uses the space that is active in the window when the request is queued,
   * not the one active later when the queue reaches it. The request is not
   * forced: it groups the tab only if the tab still has no group by then, so
   * an old request cannot replace a group the tab got in the meantime.
   */
  requestGrouping(windowId: number, tabId: number): void
  {
    this.#queueActiveSpaceRequest(windowId, tabId, false);
  }

  /** The window's state, or the default ("All") for a window never switched. */
  getState(windowId: number): SpaceWindowState
  {
    return this.#windowStates.get(windowId);
  }

  /**
   * Switches the window's active space and broadcasts the resulting state to
   * every context. Returns that state, which becomes the ack payload.
   *
   * originId identifies the context that asked for this change, and rides
   * along on the broadcast as senderId - a label saying a sidebar caused it.
   * Absent for background-internal callers. Every proxy applies the
   * broadcast regardless of it; see CONTEXT_ID in proxies/messageRouting.ts.
   */
  setActiveSpace(windowId: number, spaceId: string, originId?: string): SpaceWindowState
  {
    const state = { ...this.#windowStates.get(windowId), activeSpaceId: spaceId };
    this.#windowStates.set(windowId, state);

    chrome.runtime.sendMessage({
      action: SPACE_TAB_STATE_CHANGED,
      windowId,
      state,
      senderId: originId,
    }).catch(() =>
    {
      // Sidepanel may not be open - ignore error
    });
    return state;
  }

  /**
   * Records a tab's home space, without grouping it. The group-change handler
   * compares against it when the tab joins a group, and getSpaceForTab falls
   * back to it while the tab has no group yet. Also called in background,
   * when the startup restore links a tab again (G4).
   */
  registerTab(windowId: number, tabId: number, spaceId: string): void
  {
    this.#registry.register(windowId, tabId, spaceId);
  }

  /**
   * Activates a tab and switches its window to the tab's space.
   *
   * Used by explicit user actions (audio quick-jump, audio tabs list, the
   * "show active tab" toolbar button, the history shortcuts), so it always
   * switches space regardless of the "Follow active tab" setting - that
   * setting only governs passive following in handleTabActivated.
   *
   * The space switch is done here rather than left to onActivated: when the
   * requested tab is already the active one, Chrome fires no onActivated, so
   * relying on that side effect would silently do nothing. When the tab
   * really does change, onActivated still fires but finds the space already
   * correct.
   */
  async setActiveTabAndSpace(tabId: number): Promise<void>
  {
    // Activate the tab. background's onActivated listener adds it to history.
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (!tab.windowId) throw new Error(`tab ${tabId} has no window`);

    // Switch to the tab's space, unless the window shows "All", where every
    // tab is already visible
    const destinationSpaceId = await this.getSpaceForTab(tab.windowId, tabId);
    const currentSpaceId = this.getActiveSpace(tab.windowId);
    let spaceSwitched = false;
    if (destinationSpaceId && currentSpaceId !== 'all' && currentSpaceId !== destinationSpaceId)
    {
      this.setActiveSpace(tab.windowId, destinationSpaceId);
      spaceSwitched = true;
    }

    // Flagged explicit so the sidebar scrolls regardless of the "Follow
    // active tab" setting. This is the only scroll signal for keyboard
    // shortcuts, which never reach the sidebar, and for the "show active
    // tab" button, whose target is already active so onActivated never fires.
    this.#announceTabActivated(tab.windowId, tabId, spaceSwitched, true);
  }

  // ---------------------------------------------------------------------------
  // Background-only
  // ---------------------------------------------------------------------------

  /**
   * chrome.tabs.onCreated's entry point, for a new tab that has no group.
   * Same as requestGrouping, except that the request is dropped when a
   * createTabs job has already placed the tab.
   */
  queueNewTab(tab: chrome.tabs.Tab): void
  {
    if (tab.id === undefined || tab.windowId === undefined) return;
    this.#queueActiveSpaceRequest(tab.windowId, tab.id, true);
  }

  /**
   * Gives a space's group its new title and color in every window, after the
   * space was renamed or recolored. Background-only: SpaceManager's edit
   * callback calls it, so every window's group follows the space, including
   * windows whose sidebar is closed (D1).
   *
   * Runs on the grouping queue. A grouping job queued after the rename looks
   * the group up by the new name, so the rename has to happen first, or that
   * job would find nothing and create a second group.
   */
  renameSpaceGroups(oldTitle: string, newTitle: string, color: chrome.tabGroups.ColorEnum): Promise<void>
  {
    return this.#queue.run(async () =>
    {
      const groups = await chrome.tabGroups.query({ title: oldTitle });

      // Update the space's group in each window that has one
      for (const group of groups)
      {
        try
        {
          await chrome.tabGroups.update(group.id, { title: newTitle, color });
          if (ISSUE_52949_WORKAROUND)
          {
            // Same as createGroup: query() can return the stale title for a while
            chrome.runtime.sendMessage({
              type: 'TAB_GROUP_TITLE_SET',
              groupId: group.id,
              title: newTitle,
              color,
              windowId: group.windowId,
            }).catch(() => {});
          }
        }
        catch (error)
        {
          // The group may have closed since the query; the others still get renamed
          if (import.meta.env.DEV)
          {
            console.error(`[renameSpaceGroups] Failed to update group ${group.id}:`, error);
          }
        }
      }
    });
  }

  /** The space a tab is registered to, if any. TabAssociationManager copies it into the tab's backup entry. */
  getTabSpace(windowId: number, tabId: number): string | undefined
  {
    return this.#registry.getSpace(windowId, tabId);
  }

  /** The window's active space id, 'all' when it shows every tab. */
  getActiveSpace(windowId: number): string
  {
    return this.#windowStates.get(windowId).activeSpaceId;
  }

  /** chrome.windows.onRemoved's entry point: a closed window needs no active space or registry entries. */
  removeWindow(windowId: number): void
  {
    this.#windowStates.removeWindow(windowId);
    this.#registry.removeWindow(windowId);
  }

  /** Reads both stores back from session storage when the service worker starts. */
  async load(): Promise<void>
  {
    await Promise.all([this.#windowStates.load(), this.#registry.load()]);
  }

  /**
   * Test hook for simulating a browser restart: empties one window's
   * registry, as a restart empties session storage. Leaves the window's
   * active space alone, which the restart cases do not need cleared.
   */
  forgetTabSpacesForTest(windowId: number): void
  {
    this.#registry.removeWindow(windowId);
  }

  /** chrome.tabs.onRemoved's entry point: a closed tab needs no registry or placed-tab entry. */
  forgetTab(windowId: number, tabId: number): void
  {
    this.#registry.unregister(windowId, tabId);
    this.#placedTabs.forget(tabId);
  }

  /**
   * The space a tab belongs to right now, or undefined for "no space to
   * switch to". Priority: pinned check, then the live Chrome group, then the
   * registry.
   *
   * Pinned-site tabs are excluded first and unconditionally: pins live in the
   * global pinned bar, not any one space's bookmark folder, and are meant to
   * stay reachable without a space switch even if the tab gets dragged into a
   * space's Chrome group.
   *
   * The Chrome group comes next because it is the tab's current ground truth.
   * The registry is only a fallback for a tab with no live group, such as the
   * brief window after a bookmark tab is created and before it is grouped.
   * An ungrouped tab with no registered space returns undefined, which
   * callers treat as "All".
   */
  async getSpaceForTab(windowId: number, tabId: number): Promise<string | undefined>
  {
    // A plain in-memory lookup - no yield point on a path every tab
    // activation walks
    if (this.#deps.isPinnedManagedTab(windowId, tabId)) return undefined;

    // The live Chrome group, matched to a space by its title
    try
    {
      const tab = await chrome.tabs.get(tabId);
      if (tab.groupId && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE)
      {
        const group = await chrome.tabGroups.get(tab.groupId);
        const space = this.#findSpaceByName(group.title);
        if (space) return space.id;
      }
    }
    catch { /* Tab may not exist */ }

    // No live group to consult: fall back to the registry
    return this.#registry.getSpace(windowId, tabId);
  }

  /**
   * chrome.tabs.onActivated's follow logic, after the history push: switch
   * the window to the newly active tab's space, unless the "Follow active
   * tab" setting is off or the window shows "All", then announce the
   * activation so the sidebar can scroll. The sidebar decides whether to
   * scroll from the follow mode and spaceSwitched.
   */
  async handleTabActivated(windowId: number, tabId: number): Promise<void>
  {
    const destinationSpaceId = await this.getSpaceForTab(windowId, tabId);

    // 'off' disables space switching (and the sidebar skips scrolling)
    const followResult = await chrome.storage.local.get([FOLLOW_ACTIVE_TAB_KEY]);
    const followMode = parseFollowActiveTabMode(followResult[FOLLOW_ACTIVE_TAB_KEY]);

    // Switch to the tab's space, unless following is off or the window shows "All"
    let spaceSwitched = false;
    const currentSpaceId = this.getActiveSpace(windowId);
    if (followMode !== 'off' && destinationSpaceId && currentSpaceId !== 'all' && currentSpaceId !== destinationSpaceId)
    {
      this.setActiveSpace(windowId, destinationSpaceId);
      spaceSwitched = true;
    }

    this.#announceTabActivated(windowId, tabId, spaceSwitched, false);
  }

  /**
   * Turns a bookmark tab into a regular tab: the tab stays open, its bookmark
   * shows as unloaded, and its registry entry goes. Straight to the link's
   * owner rather than a message to a sidebar that may not be open; the
   * owner's own broadcast tells whichever sidebars are around (see G2/A.3).
   * Also what background's chrome.bookmarks.onRemoved listener calls for the
   * tab of a deleted bookmark (G1).
   */
  unlinkTab(windowId: number, tabId: number): void
  {
    this.#registry.unregister(windowId, tabId);
    this.#deps.deassociate(windowId, tabId);
  }

  /**
   * chrome.tabs.onUpdated's entry point when a tab's group changed. A
   * bookmark tab that is no longer in its space becomes a regular tab: the
   * tab stays open, and its bookmark shows as unloaded. It then gets its
   * space from its live group (see getSpaceForTab), so its registry entry
   * goes too.
   *
   * - Left every group (Chrome's "Remove from group", ungrouping the whole
   *   group): a tab in no group is in no space, so it cannot be in its
   *   bookmark's space. Decided from the link alone, without the registry,
   *   so it also covers a tab that undo or the startup restore linked
   *   without registering a space (G3). Pinned-site tabs are kept ungrouped
   *   on purpose and have no bookmark link, so they are left alone.
   * - Joined a group: Chrome reports only the new group, so whether the tab
   *   left its own space needs the space it was registered with (G4).
   */
  async onTabGroupChanged(windowId: number, tabId: number, groupId: number): Promise<void>
  {
    // Left every group
    if (groupId === chrome.tabGroups.TAB_GROUP_ID_NONE)
    {
      if (this.#deps.isBookmarkManagedTab(windowId, tabId))
      {
        this.unlinkTab(windowId, tabId);
      }
      return;
    }

    // Joined a group: compare the group's space with the registered one
    const registeredSpaceId = this.#registry.getSpace(windowId, tabId);
    if (!registeredSpaceId) return;

    const group = await chrome.tabGroups.get(groupId);
    const currentSpaceId = this.#findSpaceByName(group.title)?.id;
    if (currentSpaceId !== registeredSpaceId)
    {
      this.unlinkTab(windowId, tabId);
    }
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  #findSpaceById(spaceId: string): Space | undefined
  {
    return this.#deps.getSpaces().find(s => s.id === spaceId);
  }

  // A space by its name, which is also its Chrome group's title
  #findSpaceByName(name: string | undefined): Space | undefined
  {
    if (!name) return undefined;
    return this.#deps.getSpaces().find(s => s.name === name);
  }

  /** Tells every sidebar a tab became active, so the one showing its window can scroll to it. */
  #announceTabActivated(windowId: number, tabId: number, spaceSwitched: boolean, explicit: boolean): void
  {
    const activation: TabActivated = {
      windowId,
      tabId,
      spaceSwitched,
      // Left out for passive activations, as background always sent them
      ...(explicit ? { explicit: true } : {}),
    };
    chrome.runtime.sendMessage({ action: SPACE_TAB_TAB_ACTIVATED, ...activation }).catch(() =>
    {
      // Sidepanel may not be open - ignore error
    });
  }

  #queueActiveSpaceRequest(windowId: number, tabId: number, fromCreation: boolean): void
  {
    const spaceId = this.getActiveSpace(windowId);
    if (!spaceId || spaceId === 'all') return;

    this.#queueRequest({ tabId, windowId, spaceId, force: false, fromCreation });
  }

  #queueRequest(request: GroupingRequest): void
  {
    // Fire and forget: #processGroupingRequest logs its own failures
    void this.#queue.run(() => this.#processGroupingRequest(request));
  }

  async #processGroupingRequest(request: GroupingRequest): Promise<void>
  {
    const { tabId, windowId, spaceId, force, fromCreation } = request;

    // A createTabs job opened this tab and has already put it where it
    // belongs - grouping it into the active space now would undo that
    if (fromCreation && this.#placedTabs.take(tabId)) return;

    // Check if this is a pinned-site managed tab (keep ungrouped).
    // An in-memory lookup on TabAssociationManager's map, so no yield point
    // between the check and the ungroup below.
    if (this.#deps.isPinnedManagedTab(windowId, tabId))
    {
      // Ungroup if currently in a group
      try
      {
        const tab = await chrome.tabs.get(tabId);
        if (tab.groupId && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE)
        {
          await chrome.tabs.ungroup(tabId);
        }
      }
      catch { /* Tab may be closed */ }
      return;
    }

    try
    {
      // Verify tab still exists. Skip only if already grouped and this isn't a
      // forced move - avoids clobbering a group assigned to a newly-created
      // tab in the gap between queueing and processing.
      const tab = await chrome.tabs.get(tabId);
      if (tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE && !force) return;

      if (import.meta.env.DEV)
      {
        await backgroundTestHooks.passGate(TestGateName.GROUPING_AFTER_TAB_READ);
      }

      const space = this.#findSpaceById(spaceId);
      if (!space) return;

      // Already in the right group - nothing to do
      const existingGroupId = await findGroupByName(windowId, space.name);
      if (existingGroupId && tab.groupId === existingGroupId) return;

      await this.#groupIntoSpace(windowId, [tabId], space, existingGroupId);
    }
    catch (error)
    {
      if (import.meta.env.DEV) console.error('[processGroupingRequest] Failed:', error);
    }
  }

  /**
   * The body of a createTabs job. Each tab is recorded as placed as soon as
   * it exists, before anything can fail, so its onCreated request leaves it
   * alone even when the placement below throws.
   */
  async #createAndPlace(windowId: number, tabs: NewTab[], placement: TabPlacement): Promise<CreatedTabs>
  {
    const tabIds: number[] = [];

    // Open the tabs in the order given, so their indices come out as asked
    for (const spec of tabs)
    {
      const tab = await chrome.tabs.create({
        url: spec.url,
        index: spec.index,
        active: spec.active ?? false,
        pinned: spec.pinned,
        windowId,
      });
      if (tab.id === undefined) continue;

      this.#placedTabs.add(tab.id);
      tabIds.push(tab.id);
    }

    if (tabIds.length === 0) return { tabIds };

    const groupId = await this.#place(windowId, tabIds, placement);
    return { tabIds, groupId };
  }

  /** Puts tabs where a placement says. Returns the group they ended up in, if any. */
  async #place(windowId: number, tabIds: number[], placement: TabPlacement): Promise<number | undefined>
  {
    switch (placement.kind)
    {
      case 'none':
        return undefined;

      case 'space':
      {
        if (placement.spaceId === 'all') return undefined;

        const space = this.#findSpaceById(placement.spaceId);
        if (!space) throw new Error(`${this.managerId}: no space "${placement.spaceId}"`);

        return this.#groupIntoSpace(windowId, tabIds, space, await findGroupByName(windowId, space.name));
      }

      case 'group':
      {
        // The group the caller named, if it still exists
        if (placement.groupId !== undefined && await groupExists(placement.groupId))
        {
          await chrome.tabs.group({ tabIds, groupId: placement.groupId });
          return placement.groupId;
        }

        if (!placement.newGroup) return undefined;
        return createGroup(windowId, tabIds, placement.newGroup.title, placement.newGroup.color);
      }
    }
  }

  /** Puts tabs into a space's group: the existing one when given, otherwise a new one. */
  async #groupIntoSpace(windowId: number, tabIds: number[], space: Space, existingGroupId: number | undefined): Promise<number>
  {
    if (existingGroupId !== undefined)
    {
      await chrome.tabs.group({ tabIds, groupId: existingGroupId });
      return existingGroupId;
    }

    return createGroup(windowId, tabIds, space.name, toChromeColor(space.color));
  }
}
