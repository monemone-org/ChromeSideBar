// Local storage keys the sidebar writes per space. Unlike the session keys in
// sidebarSessionKeys.ts these survive a browser restart, so a deleted space's
// entries have to be removed or they stay forever.

const BOOKMARK_EXPANDED_STATE_PREFIX = 'bookmarkExpandedState_';

// The "All" space has no entry in the space list but keeps its own preferences
const ALL_SPACE_ID = 'all';

export class SpaceLocalKeys
{
  /**
   * The one record of every space's last used "Add to Bookmark" folder
   * (spaceId -> folderId). useChromeLocalStorage stores it as a JSON string.
   */
  static readonly LAST_SELECTED_BOOKMARK_FOLDER_PER_SPACE = 'lastSelectedBookmarkFolderPerSpace';

  /** Which bookmark folders are expanded in one space (folderId -> true). */
  static bookmarkExpandedState(spaceId: string): string
  {
    return `${BOOKMARK_EXPANDED_STATE_PREFIX}${spaceId}`;
  }

  /** The space id a bookmarkExpandedState key belongs to, or undefined for any other key. */
  static spaceIdOfBookmarkExpandedState(key: string): string | undefined
  {
    return key.startsWith(BOOKMARK_EXPANDED_STATE_PREFIX) ? key.slice(BOOKMARK_EXPANDED_STATE_PREFIX.length) : undefined;
  }
}

/** One space's preferences, as DeleteSpaceAction keeps them for undo. */
export interface SpacePreferencesSnapshot
{
  bookmarkExpandedState?: unknown;
  lastSelectedBookmarkFolderId?: string;
}

/**
 * Reads, removes and restores the preferences a space keeps in local storage:
 * its expanded bookmark folders and its last used "Add to Bookmark" folder.
 */
export class SpacePreferences
{
  /**
   * Removes one space's preferences and returns what they were, so an undo
   * can put them back. Used when the space is deleted.
   */
  static async take(spaceId: string): Promise<SpacePreferencesSnapshot>
  {
    const expandedKey = SpaceLocalKeys.bookmarkExpandedState(spaceId);
    const stored = await chrome.storage.local.get(expandedKey);
    const record = await SpacePreferences.#readLastFolderRecord();

    const snapshot: SpacePreferencesSnapshot = {
      bookmarkExpandedState: stored[expandedKey],
      lastSelectedBookmarkFolderId: record[spaceId],
    };

    await chrome.storage.local.remove(expandedKey);
    if (spaceId in record)
    {
      delete record[spaceId];
      await SpacePreferences.#writeLastFolderRecord(record);
    }
    return snapshot;
  }

  /** Puts back what take() returned. Used when the space delete is undone. */
  static async restore(spaceId: string, snapshot: SpacePreferencesSnapshot): Promise<void>
  {
    if (snapshot.bookmarkExpandedState !== undefined)
    {
      await chrome.storage.local.set({ [SpaceLocalKeys.bookmarkExpandedState(spaceId)]: snapshot.bookmarkExpandedState });
    }

    if (snapshot.lastSelectedBookmarkFolderId !== undefined)
    {
      const record = await SpacePreferences.#readLastFolderRecord();
      record[spaceId] = snapshot.lastSelectedBookmarkFolderId;
      await SpacePreferences.#writeLastFolderRecord(record);
    }
  }

  /**
   * Removes the preferences of every space not in `liveSpaceIds` ("All"
   * always stays). Catches what deletes before this cleanup existed left
   * behind. Background runs it at startup.
   */
  static async pruneExcept(liveSpaceIds: ReadonlySet<string>): Promise<void>
  {
    const isGone = (spaceId: string) => spaceId !== ALL_SPACE_ID && !liveSpaceIds.has(spaceId);

    // Expanded-folder keys of spaces that no longer exist
    const allKeys = Object.keys(await chrome.storage.local.get(null));
    const staleKeys = allKeys.filter(key =>
    {
      const spaceId = SpaceLocalKeys.spaceIdOfBookmarkExpandedState(key);
      return spaceId !== undefined && isGone(spaceId);
    });
    if (staleKeys.length > 0) await chrome.storage.local.remove(staleKeys);

    // Remembered folders of spaces that no longer exist
    const record = await SpacePreferences.#readLastFolderRecord();
    const staleSpaceIds = Object.keys(record).filter(isGone);
    if (staleSpaceIds.length > 0)
    {
      for (const spaceId of staleSpaceIds) delete record[spaceId];
      await SpacePreferences.#writeLastFolderRecord(record);
    }
  }

  // useChromeLocalStorage stores the record as a JSON string
  static async #readLastFolderRecord(): Promise<Record<string, string>>
  {
    const key = SpaceLocalKeys.LAST_SELECTED_BOOKMARK_FOLDER_PER_SPACE;
    const raw = (await chrome.storage.local.get(key))[key];
    if (raw === undefined) return {};
    try
    {
      return typeof raw === 'string' ? JSON.parse(raw) : { ...raw };
    }
    catch
    {
      return {};
    }
  }

  // Written in the same JSON-string form useChromeLocalStorage reads
  static async #writeLastFolderRecord(record: Record<string, string>): Promise<void>
  {
    await chrome.storage.local.set({ [SpaceLocalKeys.LAST_SELECTED_BOOKMARK_FOLDER_PER_SPACE]: JSON.stringify(record) });
  }
}
