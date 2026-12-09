// The wire contract for SpaceTabManager, owned by neither side.
//
// impl/spaceTabManager.ts implements SpaceTabManagerApi;
// proxies/spaceTabManagerProxy.ts implements Remote<SpaceTabManagerApi>.
// Both import this file, so the two signatures cannot drift apart silently -
// and neither has to import the other.
//
// SpaceTabManager owns background's grouping queue, the one place that puts
// a new tab into a Chrome group. See
// docs/decisions/2026-11-23-new-tab-grouping-two-writers.md for why a tab the
// sidebar creates has to be placed there too, rather than by the sidebar.
// It also activates a tab together with its space, and announces every tab
// activation so the sidebar can scroll to it.

import { ManagerId, makeManagerActionId } from '../proxies/messageRouting';
import { SpaceWindowState } from '../../utils/spaceMessages';

/** One tab for createTabs to open. */
export interface NewTab
{
  url: string;
  index?: number;
  // Defaults to false, so a new tab does not steal focus unless asked to
  active?: boolean;
  pinned?: boolean;
}

/**
 * Where createTabs puts the tabs it opens. Every tab of one call gets the
 * same placement and ends up in the same group.
 */
export type TabPlacement =
  // The space's Chrome group, found by title or created if the space has
  // none. 'all' means no group.
  | { kind: 'space'; spaceId: string }
  // A particular group: groupId if that group still exists, otherwise a new
  // group made from newGroup, and with neither, no group.
  | { kind: 'group'; groupId?: number; newGroup?: { title: string; color: chrome.tabGroups.ColorEnum } }
  // No group, and background must not group the tabs later either.
  | { kind: 'none' };

/** What createTabs reports back: the new tabs, in order, and the group they ended up in. */
export interface CreatedTabs
{
  tabIds: number[];
  groupId?: number;
}

/**
 * Broadcast to every context when a window's active space changes, with the
 * window's whole resulting state: { windowId, state, senderId? }. The proxy's
 * mirror applies every one for its window, its own echo included.
 */
export const SPACE_TAB_STATE_CHANGED = makeManagerActionId(ManagerId.SPACE_TAB, 'stateChanged');

/**
 * Broadcast on every tab activation, so the sidebar showing that window can
 * scroll the tab into view. Sent from two places:
 * - handleTabActivated, for passive activations (Chrome switched tabs on its
 *   own). The sidebar applies the "Follow active tab" setting to these.
 * - setActiveTabAndSpace, for explicit user actions (history navigation and
 *   its keyboard shortcuts, audio quick-jump, the "show active tab" button),
 *   flagged explicit. The sidebar always scrolls for these, whatever the
 *   setting says. This is the only scroll signal the history shortcuts have,
 *   since chrome.commands never reaches the sidebar.
 */
export const SPACE_TAB_TAB_ACTIVATED = makeManagerActionId(ManagerId.SPACE_TAB, 'tabActivated');

/** Payload of SPACE_TAB_TAB_ACTIVATED. */
export interface TabActivated
{
  windowId: number;
  tabId: number;
  // Whether the activation switched the window to another space
  spaceSwitched: boolean;
  // Set for activations the user asked for directly, which always scroll
  explicit?: boolean;
}

/**
 * The subset of SpaceTabManager the sidebar can call.
 */
export interface SpaceTabManagerApi
{
  /**
   * Opens tabs and places them, as one job in the grouping queue. Background's
   * own request for each new tab (from chrome.tabs.onCreated) is queued
   * behind the job, so it finds the tab already placed and leaves it alone.
   */
  createTabs(windowId: number, tabs: NewTab[], placement: TabPlacement): Promise<CreatedTabs>;

  /** Moves an existing tab into a space's group, even when it is already in another group. */
  assignTabToSpace(windowId: number, tabId: number, spaceId: string): void;

  /**
   * Groups a tab into the window's active space, but only if the tab still
   * has no group by the time the queue reaches it.
   */
  requestGrouping(windowId: number, tabId: number): void;

  /** The window's state, which says which space it shows. */
  getState(windowId: number): SpaceWindowState;

  /** Switches the window's active space. Returns the resulting state. */
  setActiveSpace(windowId: number, spaceId: string): SpaceWindowState;

  /**
   * Records a tab's home space, without grouping it. Background needs it to
   * see a bookmark tab leave its space by joining another space's group.
   */
  registerTab(windowId: number, tabId: number, spaceId: string): void;

  /**
   * Activates a tab and switches its window to the tab's space, whatever the
   * "Follow active tab" setting says, then broadcasts an explicit
   * SPACE_TAB_TAB_ACTIVATED so the sidebar scrolls to it. Throws when the tab
   * cannot be activated.
   */
  setActiveTabAndSpace(tabId: number): Promise<void>;
}
