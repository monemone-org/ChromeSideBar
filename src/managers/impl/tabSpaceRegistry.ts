// TabSpaceRegistry - tracks the home space for bookmark tabs.
//
// A plain store inside SpaceTabManager, which is the only class that reads or
// writes it. The sidebar registers a tab through
// spaceTabManagerProxy.registerTab. Stored in session storage, so it survives
// a service worker restart but not a browser restart.

/** What TabSpaceRegistry tells its owner about, passed in at construction. */
export interface TabSpaceRegistryDeps
{
  // A tab was registered to a space. SpaceTabManager copies it into the tab's
  // association backup, since this registry does not survive a restart.
  onRegistered?(windowId: number, tabId: number, spaceId: string): void;
}

export class TabSpaceRegistry
{
  static STORAGE_KEY = 'bg_tabSpaces';

  // Map<windowId, Map<tabId, spaceId>>
  #registry: Map<number, Map<number, string>> = new Map();
  #deps: TabSpaceRegistryDeps;

  constructor(deps: TabSpaceRegistryDeps = {})
  {
    this.#deps = deps;
  }

  register(windowId: number, tabId: number, spaceId: string): void
  {
    if (!this.#registry.has(windowId))
    {
      this.#registry.set(windowId, new Map());
    }
    this.#registry.get(windowId)!.set(tabId, spaceId);
    this.save();
    this.#deps.onRegistered?.(windowId, tabId, spaceId);
  }

  getSpace(windowId: number, tabId: number): string | undefined
  {
    return this.#registry.get(windowId)?.get(tabId);
  }

  unregister(windowId: number, tabId: number): void
  {
    this.#registry.get(windowId)?.delete(tabId);
    this.save();
  }

  private save(): void
  {
    const data: Array<[number, Array<[number, string]>]> = [];
    for (const [windowId, tabMap] of this.#registry)
    {
      data.push([windowId, Array.from(tabMap.entries())]);
    }
    chrome.storage.session.set({ [TabSpaceRegistry.STORAGE_KEY]: data });
  }

  // Saved straight away, so session storage no longer holds the window and a
  // service worker restart cannot load it back
  removeWindow(windowId: number): void
  {
    this.#registry.delete(windowId);
    this.save();
  }

  async load(): Promise<void>
  {
    const result = await chrome.storage.session.get([TabSpaceRegistry.STORAGE_KEY]);
    const data = result[TabSpaceRegistry.STORAGE_KEY];
    if (data)
    {
      for (const [windowId, entries] of data)
      {
        this.#registry.set(windowId, new Map(entries));
      }
    }
  }
}
