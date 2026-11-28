// =============================================================================
// Space types shared between background.ts and the sidebar. The messages that
// used to be listed here now belong to the managers in src/managers/ - see
// src/managers/proxies/messageRouting.ts.
// =============================================================================

// chrome.storage.local key for the array of Space definitions
export const SPACES_STORAGE_KEY = 'spaces';

// =============================================================================
// Space Definition (source of truth - shared between background and sidebar)
// =============================================================================

export interface Space
{
  id: string;
  name: string;
  icon: string;                           // Lucide icon name or emoji
  color: string;                          // Chrome color name or hex (e.g. 'blue', '#FF5733')
  bookmarkFolderPath: string;             // e.g. "Bookmarks Bar/Work" (legacy, may contain '/')
  bookmarkFolderSegments?: string[];      // structured path e.g. ["Bookmarks Bar", "A/B"] - unambiguous
}

// Special "All" space - not stored, always prepended to allSpaces at runtime
export const ALL_SPACE: Space = {
  id: 'all',
  name: 'All',
  icon: 'LayoutGrid',
  color: 'grey',
  bookmarkFolderPath: '',
};

// =============================================================================
// Shared Types
// =============================================================================

/**
 * Per-window space state managed by background.ts.
 *
 * Space ↔ Chrome tab group linking:
 * - Spaces link to Chrome tab groups by matching Space.name to group.title
 * - This allows automatic reconnection after Chrome restart
 * - Each window can have its own group for the same Space
 */
export interface SpaceWindowState
{
  activeSpaceId: string;
}

export const DEFAULT_WINDOW_STATE: SpaceWindowState = {
  activeSpaceId: 'all',
};
