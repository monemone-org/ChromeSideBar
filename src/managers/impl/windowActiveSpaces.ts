// WindowActiveSpaces - which space each window is showing.
//
// A plain store inside SpaceTabManager, which is the only class that reads or
// writes it. It does not broadcast: SpaceTabManager does that after each
// write, since it knows who asked for the change and owns the action names.
// Stored in session storage, one key per window, so it survives a service
// worker restart but not a browser restart.

import { SpaceWindowState, DEFAULT_WINDOW_STATE } from '../../utils/spaceMessages';

export class WindowActiveSpaces
{
  static STORAGE_KEY_PREFIX = 'spaceWindowState_';

  #states = new Map<number, SpaceWindowState>();  // windowId -> state

  #storageKey(windowId: number): string
  {
    return `${WindowActiveSpaces.STORAGE_KEY_PREFIX}${windowId}`;
  }

  /** The window's state, or the default ("All") for a window never switched. */
  get(windowId: number): SpaceWindowState
  {
    return this.#states.get(windowId) || { ...DEFAULT_WINDOW_STATE };
  }

  set(windowId: number, state: SpaceWindowState): void
  {
    this.#states.set(windowId, state);
    chrome.storage.session.set({ [this.#storageKey(windowId)]: state });
  }

  // Drops the window's key from session storage too. Leaving it there would
  // let load() bring the closed window back after a service worker restart.
  removeWindow(windowId: number): void
  {
    this.#states.delete(windowId);
    chrome.storage.session.remove(this.#storageKey(windowId));
  }

  async load(): Promise<void>
  {
    const result = await chrome.storage.session.get(null);

    // Session storage holds one key per window, so pick out the ones that are
    // ours and turn the windowId back into a number
    for (const [key, value] of Object.entries(result))
    {
      if (key.startsWith(WindowActiveSpaces.STORAGE_KEY_PREFIX))
      {
        const windowId = parseInt(key.replace(WindowActiveSpaces.STORAGE_KEY_PREFIX, ''), 10);
        if (!isNaN(windowId))
        {
          this.#states.set(windowId, value as SpaceWindowState);
        }
      }
    }
  }
}
