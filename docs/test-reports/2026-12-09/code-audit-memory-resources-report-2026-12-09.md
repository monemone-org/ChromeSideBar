# Code Audit: Memory & Resources

**Date:** 2026-12-09

## Purpose

This audit looks for memory and resource leaks in the extension. It checks for collections that grow and never shrink, storage keys that are never removed, listeners and timers that are never cleaned up, and stale closures. The previous audit was `docs/test-reports/2026-01-23/code-audit-memory-resources-report-2026-01-23.md`. A lot has changed since then, mainly the move of state into the background managers.

## Summary Table

| Fix Status | Issue # | Description | Priority | Recommended | Dev Notes |
|---|---|---|---|---|---|
| Fixed | 1 | Background `removeWindow()` methods don't update session storage, so a closed window's state comes back after a service worker restart | Low | Yes | Fixed in the four `removeWindow()` methods. Covered by in-panel case E.4 |
| Fixed | 2 | The sidebar's per-window session keys (`scrollTop_*`, `tabGroupExpandedState_*`) are never removed | Low | Yes | Background removes them in `windows.onRemoved`, key formats shared in `src/utils/sidebarSessionKeys.ts`. Covered by in-panel case E.5 |
| Fixed | 3 | Per-space data in local storage outlives a deleted space, and stays there across restarts | Low | Yes | Went with removing on delete and restoring on undo (`DeleteSpaceAction`), plus a prune at background startup for older leftovers. Covered by Test Runner Z.1 to Z.6, and E.6 for the startup prune |
| Fixed | 4 | Stale `windowId` in `useTabs`, so the batch-close suppression never runs | Low | Yes | Option A plus a guard: the effect waits for `windowId` and lists it as a dependency, so its listeners are attached once, with the real id. Covered by in-panel case F.5 |
| Won't fix | 5 | `audibleTabs` in BookmarkTabsContext tracks every tab, not just managed ones | Low | No | |
| Won't fix | 6 | A `PlacedTabs` entry stays until its tab closes when the tab was created in "All" | Low | No | |

### What was checked and found fine

- **Listeners in `useEffect`:** every `addListener` / `addEventListener` in a hook or component has a matching remove in its cleanup.
- **Module-level collections:** `refreshCallbacks`, `useInView`'s `listeners`, `pendingGroupCreation`, `MirrorStore` listeners and `IconSvgCache` listeners all remove their entries.
- **`IconSvgCache.dataUrls`:** it only grows, but its size is capped by the Lucide icon set and it lives only while the panel is open.
- **`subscribeToBroadcast`:** it adds one `runtime.onMessage` listener per action and never removes it. That's on purpose, since the proxies are singletons and repeat registrations are ignored.
- **Background in-memory maps:** `TabHistoryManager`, `TabSpaceRegistry`, `WindowActiveSpaces`, `TabAssociationManager` and `TabGroupTracker` all drop a window's entries in memory when it closes, and drop per-tab entries in `tabs.onRemoved`.
- **Tab history:** it's trimmed to ±25 entries around the current position. `lastAudibleTabIds` is capped at 5.
- **Tab association backup in local storage:** it's removed when a window closes. Windows that no longer exist are pruned in `removeBackupWindowId`, and backups that match no window are removed by `restoreFromBackup`.
- **`GroupingQueue` and `TabAssociationBackupStore`:** both queues drain, and a failed job doesn't block the ones after it.
- **Timers:** debounce and hold timers are cleared on unmount. The `scrollHelpers` retry stops after 2 seconds, and a newer request cancels an older one.
- **Undo:** only the last action is kept (`lastAction`), so undo snapshots don't pile up.
- **`recentFilters`:** capped at 5. `savedFilters` only grows when the user saves a filter, which is fine.

---

## Issue #1: Background `removeWindow()` doesn't update session storage

### Problem

When a window closes, the background managers delete its entry from their in-memory maps, but not from session storage. If the service worker then goes idle and restarts, which happens often in MV3, `load()` reads the closed window's data back into memory. Nothing removes it after that, because `windows.onRemoved` has already fired for that window. Managers that save their whole map (tab history, the tab-space registry) then write the resurrected entry back on their next save. So it stays for the rest of the browser session.

Each entry is tiny: by then the window's tabs have already been removed one by one, so the history stack and registry map are empty. That's why the priority is low. It's still a real leak that grows with every window opened and closed, and that includes every Space Navigator popup.

### Cause

- `src/managers/impl/windowActiveSpaces.ts`, `removeWindow()`: only `#states.delete()`. The per-window key `spaceWindowState_{windowId}` is never removed from session storage.
- `src/managers/impl/tabHistoryManager.ts`, `removeWindow()`: deletes from `#history` but doesn't call `save()`.
- `src/managers/impl/tabSpaceRegistry.ts`, `removeWindow()`: deletes from `#registry` but doesn't call `save()`.
- `src/background.ts`, `TabGroupTracker.removeWindow()`: same problem. Auto-grouping is off, though (`ENABLE_AUTO_GROUP_NEW_TABS = false`), so nothing writes this key today.

`TabAssociationManager.removeWindow()` already does this correctly: it removes the session key and the backup.

### Suggested Fixes

#### Option A: Persist in each `removeWindow()`

```typescript
// WindowActiveSpaces
removeWindow(windowId: number): void
{
  this.#states.delete(windowId);
  chrome.storage.session.remove(this.#storageKey(windowId));
}

// TabHistoryManager and TabSpaceRegistry
removeWindow(windowId: number): void
{
  this.#history.delete(windowId);
  this.#navigatingWindows.delete(windowId);
  this.save();
}
```

**Why it works**: session storage then matches memory once a window is gone, so a restart has nothing stale to load.

**Pros/Cons**:
- Pros: small, local change that follows the pattern `TabAssociationManager` already uses
- Cons: none worth mentioning

#### Option B: Prune on `load()`

Have each `load()` call `chrome.windows.getAll()` and skip any window that no longer exists.

**Why it works**: dead windows get filtered out on every service worker start.

**Pros/Cons**:
- Pros: also cleans up anything that was already leaked
- Cons: adds an extra async call to each manager's startup path, and it fixes the symptom rather than the cause

### Recommendation

Option A. It's a few lines and fixes the root cause. Anything that leaked before the fix goes away on the next browser restart anyway.

---

## Issue #2: The sidebar's per-window session keys are never removed

### Problem

The sidebar writes these session keys:

- `scrollTop_{windowId}_{spaceId}`: one key per window per space visited
- `tabGroupExpandedState_{windowId}`: one key per window. Its record is keyed by groupId and is never pruned either, and Chrome doesn't reuse group ids, so it keeps growing within a session.

No code removes these keys. They pile up for every window opened during a browser session. Session storage is cleared when the browser restarts, so the problem is bounded, but for people who keep the browser open for weeks it's slow, steady growth. Session storage also has a 10 MB quota.

### Cause

- `src/App.tsx:84` (`getScrollTopKey`), written at lines 130 and 145
- `src/components/TabList.tsx:68` (`getTabGroupExpandedStateKey`), written at line 912

The sidebar can't clean up after itself here, because it isn't running when its window closes. Only background sees `windows.onRemoved`.

### Suggested Fixes

#### Option A: Background removes them in `windows.onRemoved`

In the existing `chrome.windows.onRemoved` listener, read all session keys and remove the ones that belong to that window:

```typescript
// Drop the sidebar's per-window session keys for the closed window
const all = await chrome.storage.session.get(null);
const stale = Object.keys(all).filter(key =>
  key === `tabGroupExpandedState_${windowId}` || key.startsWith(`scrollTop_${windowId}_`));
if (stale.length > 0) await chrome.storage.session.remove(stale);
```

Ideally the key formats would move to a shared module (for example `src/constants.ts`), so background and the sidebar don't each keep a copy of the string format.

**Why it works**: background is the only context that's sure to see the window close.

**Pros/Cons**:
- Pros: one place handles cleanup for every per-window key, including Issue #1's keys if we want
- Cons: background now knows about key names the sidebar owns

#### Option B: Prune the group-expanded record on write

When TabList saves `expandedGroups`, drop groupIds that aren't in the current `tabGroups`.

**Why it works**: it bounds that one record to the groups that are open.

**Pros/Cons**:
- Pros: local to TabList
- Cons: doesn't handle the keys of closed windows, and a group that's briefly missing during a reload could lose its collapsed state

### Recommendation

Option A, with the key formats moved to a shared module. Option B isn't worth the risk of losing collapsed state.

---

## Issue #3: Per-space data in local storage outlives a deleted space

### Problem

Two pieces of per-space data live in `chrome.storage.local`, which survives browser restarts:

- `bookmarkExpandedState_{spaceId}`: one key per space
- `lastSelectedBookmarkFolderPerSpace`: one record keyed by spaceId

Deleting a space removes neither of them, so they stay forever. Also, inside each `bookmarkExpandedState_*` record, folder ids are added when a folder is expanded but never removed when the folder is deleted.

Each item is small, so this only matters for someone who creates and deletes a lot of spaces or folders over months. It's still the only leak in this audit that survives a restart.

### Cause

- `src/components/BookmarkTree.tsx:73` (`getExpandedStateKey`), written at line 1209
- `src/components/TabList.tsx:1050` (`lastSelectedBookmarkFolderPerSpace`)
- `src/actions/deleteSpaceAction.ts` and `SpaceManager.removeSpace` don't touch either one

### Suggested Fixes

#### Option A: Prune at background startup

In `SpaceManager.load()` (or right after it), find the `bookmarkExpandedState_*` keys and `lastSelectedBookmarkFolderPerSpace` entries whose spaceId isn't `'all'` and isn't in the space list, and remove them.

**Why it works**: deleted spaces get cleaned up at a point where undo is no longer possible.

**Pros/Cons**:
- Pros: safe with undo, since deleting a space and undoing it keeps the same id within the session. It also cleans up anything that already leaked.
- Cons: cleanup is delayed until the next service worker start. That's fine, because it's frequent.

#### Option B: Remove when the space is deleted

Remove the keys in `SpaceManager.removeSpace`.

**Why it works**: cleanup happens right away.

**Pros/Cons**:
- Pros: simple
- Cons: undoing a space delete would lose the folder expand state and the remembered folder

#### Folder ids inside the records

Pruning dead folder ids would mean checking each id against the bookmark tree. It's doable when BookmarkTree loads the state, but the gain is very small.

### Recommendation

Option A for the space-level keys. Skip pruning folder ids for now.

---

## Issue #4: Stale `windowId` in `useTabs`, so the batch-close suppression never runs

### Problem

`useTabs` registers its tab listeners in an effect whose dependencies are only `[fetchTabs]`, but the handler also reads `windowId`. TabList calls `useTabs(windowId ?? undefined)`. `windowId` starts as `null` in SpacesContext and is set asynchronously. The effect runs once on the first render, so its handler holds `windowId === undefined`. When the real id arrives, `fetchTabs` hasn't changed, so React skips the effect and the listeners keep that first handler. That means `batchOperationWindows.has(windowId)` is never true, and the suppression that `closeTabs` sets up does nothing. Closing N tabs still triggers fetches from the onRemoved events. The 50 ms debounce merges most of them, which is why nobody has noticed.

This is a stale-closure bug rather than a leak. It's on the memory checklist, and the side effect is extra `tabs.query` calls and re-renders.

### Cause

`src/hooks/useTabs.ts:100-129`: `handleUpdate` closes over `windowId`, but the effect's dependency array is `[fetchTabs]`.

### Suggested Fixes

#### Option A: Add `windowId` to the dependency array

**Why it works**: the effect registers its listeners again with the current `windowId` once it's known.

**Pros/Cons**:
- Pros: a one-word change
- Cons: removes and re-adds the 7 listeners once, when `windowId` arrives. That's harmless.

#### Option B: Read `windowId` through a ref

**Why it works**: the handler always sees the latest value, and the listeners aren't re-registered.

**Pros/Cons**:
- Pros: no re-subscription
- Cons: a bit more code

#### Option C: Remove the batch suppression

**Why it works**: the debounce already merges the events. If the suppression has never worked and nobody has missed it, it's dead code.

**Pros/Cons**:
- Pros: less code
- Cons: closing a lot of tabs might do a few more fetches than it would with the suppression working

### Recommendation

Option A. It's the smallest change and makes the code do what it says. If you would rather simplify, Option C is reasonable too.

---

## Issue #5: `audibleTabs` tracks every tab, not just managed ones

### Problem

`handleTabUpdated` in BookmarkTabsContext adds any tab that becomes audible to `audibleTabs`, in any window. Stale ids are only pruned when `tabToItem` changes, so an unmanaged tab closed while it was still playing stays in the Set until the next association change.

### Cause

`src/contexts/BookmarkTabsContext.tsx:279-294`, where the audible branch doesn't check `tabToItemRef`.

### Suggested Fixes

#### Option A: Only track managed tabs

Guard the audible branch with `tabToItemRef.current.has(tabId)`, the same way the live-info branch below it does. First check that nothing relies on `audibleTabs` for unmanaged tabs.

#### Option B: Leave it

### Recommendation

Leave it (Option B). The Set can only hold tabs that played audio, so it stays tiny and resets whenever the panel reloads. Revisit only if you change this code for another reason.

---

## Issue #6: A `PlacedTabs` entry stays until its tab closes when created in "All"

### Problem

`SpaceTabManager.#createAndPlace` records every tab it creates in `#placedTabs`, so the `onCreated` grouping request for that tab can be skipped. But when the window shows "All", `#queueActiveSpaceRequest` returns early and never queues that request. So `take()` never runs, and the entry stays until the tab closes, when `forgetTab()` removes it.

### Cause

`src/managers/impl/spaceTabManager.ts`, the interaction between `#createAndPlace`, `queueNewTab` and `#queueActiveSpaceRequest`.

### Suggested Fixes

#### Option A: Leave it

The entries are bounded by the number of open tabs, and closing the tab removes them.

#### Option B: Clear the entry when no request is queued

Have `queueNewTab` call `#placedTabs.forget(tab.id)` when `#queueActiveSpaceRequest` decides not to queue.

### Recommendation

Leave it (Option A). It's bounded, cleaned up correctly, and a service worker restart wipes it anyway.
