import { UndoableAction } from './types';
import { truncateTitle } from '../utils/truncateTitle';
import { spaceTabManagerProxy } from '../managers/proxies/spaceTabManagerProxy';
import { spaceManagerProxy } from '../managers/proxies/spaceManagerProxy';

interface TabSnapshot
{
  tabId: number;
  url: string;
  title: string;
  index: number;
  groupId: number;           // -1 = ungrouped
  groupTitle?: string;       // For group recreation on undo
  groupColor?: chrome.tabGroups.ColorEnum;
  itemKey?: string;          // "bookmark-{id}" or "pinned-{id}"
  spaceId?: string;          // Space whose group the tab was in at close time
}

/**
 * Undoable action for closing one or more browser tabs.
 * Snapshots tab info (URL, index, group, associations) before closing
 * so they can be restored on undo.
 */
export class CloseTabAction implements UndoableAction
{
  description = '';
  private tabIds: number[];
  private windowId: number;
  private snapshots: TabSnapshot[] = [];
  private getItemKeyForTab?: (tabId: number) => string | null;
  private restoreAssociation?: (tabId: number, itemKey: string, spaceId?: string) => Promise<void>;

  constructor(
    tabIds: number[],
    windowId: number,
    getItemKeyForTab?: (tabId: number) => string | null,
    restoreAssociation?: (tabId: number, itemKey: string, spaceId?: string) => Promise<void>
  )
  {
    this.tabIds = tabIds;
    this.windowId = windowId;
    this.getItemKeyForTab = getItemKeyForTab;
    this.restoreAssociation = restoreAssociation;
  }

  async do(): Promise<void>
  {
    // Snapshot each tab before closing
    this.snapshots = [];
    const groupCache = new Map<number, { title: string; color: chrome.tabGroups.ColorEnum }>();

    for (const tabId of this.tabIds)
    {
      try
      {
        const tab = await chrome.tabs.get(tabId);
        const snapshot: TabSnapshot = {
          tabId,
          url: tab.url || 'chrome://newtab',
          title: tab.title || '',
          index: tab.index,
          groupId: tab.groupId ?? -1,
        };

        // Capture group info (cached per groupId)
        if (snapshot.groupId !== -1)
        {
          if (!groupCache.has(snapshot.groupId))
          {
            try
            {
              const group = await chrome.tabGroups.get(snapshot.groupId);
              groupCache.set(snapshot.groupId, {
                title: group.title || '',
                color: group.color,
              });
            }
            catch { /* group may not exist */ }
          }
          const groupInfo = groupCache.get(snapshot.groupId);
          if (groupInfo)
          {
            snapshot.groupTitle = groupInfo.title;
            snapshot.groupColor = groupInfo.color;
          }
        }

        // Capture the tab's space now, while the group title still matches
        // the space's name. A rename before undo would break a lookup by
        // title later (B.3d), but the space id survives the rename. Matched
        // by group title the same way background matches groups to spaces.
        if (snapshot.groupTitle)
        {
          snapshot.spaceId = spaceManagerProxy.snapshot.find(s => s.name === snapshot.groupTitle)?.id;
        }

        // Capture bookmark/pinned association
        if (this.getItemKeyForTab)
        {
          const itemKey = this.getItemKeyForTab(tabId);
          if (itemKey)
          {
            snapshot.itemKey = itemKey;
          }
        }

        this.snapshots.push(snapshot);
      }
      catch
      {
        // Tab may already be gone — skip
      }
    }

    // Build description
    if (this.snapshots.length === 1)
    {
      const name = this.snapshots[0].title || this.snapshots[0].url;
      this.description = `Closed "${truncateTitle(name)}"`;

    }
    else
    {
      this.description = `Closed ${this.snapshots.length} tabs`;
    }

    if (import.meta.env.DEV)
    {
      console.log(`[CloseTabAction] do: closing ${this.snapshots.length} tabs:`,
        this.snapshots.map(s => `"${s.title}" (tabId=${s.tabId}, idx=${s.index}, group=${s.groupTitle ?? 'none'})`));
    }

    // Close all tabs in a single API call
    const idsToClose = this.snapshots.map(s => s.tabId);
    if (idsToClose.length > 0)
    {
      await chrome.tabs.remove(idsToClose);
    }
  }

  async undo(): Promise<void>
  {
    if (import.meta.env.DEV)
    {
      console.log(`[CloseTabAction] undo: restoring ${this.snapshots.length} tabs`);
    }

    // Sort by index ascending so tabs are recreated in correct positional order
    const sorted = [...this.snapshots].sort((a, b) => a.index - b.index);

    // Track group title+color -> new groupId mapping (for groups that need recreation)
    const groupMap = new Map<string, number>();

    for (const snapshot of sorted)
    {
      try
      {
        // Recreate the tab: in its space's group when its space is known,
        // else in its old group when it had one, else ungrouped
        let newTabId: number | undefined;

        // The space the tab was in at close time, if it still exists. A space
        // deleted since then falls back to the old group below
        const space = snapshot.spaceId
          ? spaceManagerProxy.snapshot.find(s => s.id === snapshot.spaceId)
          : undefined;

        if (space)
        {
          // Back into the space's group, found by the space's current name or
          // created with its current name and color. A space renamed since
          // the close still gets its own group back, not an orphan group
          // with the old title (B.3e)
          const { tabIds } = await spaceTabManagerProxy.createTabs(
            this.windowId,
            [{ url: snapshot.url, index: snapshot.index }],
            { kind: 'space', spaceId: space.id }
          );
          newTabId = tabIds[0];
        }
        else if (snapshot.groupId !== -1 && snapshot.groupTitle !== undefined)
        {
          // SpaceTabManager creates and groups the tab as one job, so
          // background's own grouping of the new tab cannot move it out of
          // the group in between - see
          // docs/decisions/2026-11-23-new-tab-grouping-two-writers.md.
          // The group is the one recreated earlier in this undo batch, else
          // the original (still there if not all its tabs were closed), else
          // a new group with the old title and color.
          const groupKey = `${snapshot.groupTitle}|${snapshot.groupColor}`;
          const { tabIds, groupId } = await spaceTabManagerProxy.createTabs(
            this.windowId,
            [{ url: snapshot.url, index: snapshot.index }],
            {
              kind: 'group',
              groupId: groupMap.get(groupKey) ?? snapshot.groupId,
              newGroup: { title: snapshot.groupTitle, color: snapshot.groupColor ?? 'grey' },
            }
          );
          if (groupId !== undefined) groupMap.set(groupKey, groupId);
          newTabId = tabIds[0];
        }
        else
        {
          // A tab that had no group comes back like any new tab: background
          // puts it in the active space
          const newTab = await chrome.tabs.create({
            url: snapshot.url,
            active: false,
            windowId: this.windowId,
            index: snapshot.index,
          });
          newTabId = newTab.id;
        }

        if (newTabId === undefined) continue;

        if (import.meta.env.DEV)
        {
          console.log(`[CloseTabAction] undo: created tab "${snapshot.title}" → id=${newTabId} `
            + `(idx=${snapshot.index}, group=${snapshot.groupTitle ?? 'none'})`);
        }

        // Restore bookmark/pinned association
        if (snapshot.itemKey && this.restoreAssociation)
        {
          try
          {
            // The space whose group the tab was in when it closed, recorded
            // by do() so a space renamed since then is still found. None if
            // that space was deleted since
            await this.restoreAssociation(newTabId, snapshot.itemKey, space?.id);
          }
          catch (err)
          {
            console.error(`[CloseTabAction] undo: failed to restore association for tab ${newTabId}:`, err);
          }
        }
      }
      catch (err)
      {
        console.error(`[CloseTabAction] undo: failed to restore tab "${snapshot.title}":`, err);
      }
    }

    if (import.meta.env.DEV)
    {
      console.log('[CloseTabAction] undo: complete');
    }
  }
}
