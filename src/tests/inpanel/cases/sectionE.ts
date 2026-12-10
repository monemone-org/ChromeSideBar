// Section E - Restart / reload durability.
// docs/test/tab-space-association-test-cases.md#section-e---restart--reload-durability

import { TestCase, TestStep } from '../types';
import { tabHistoryManagerProxy } from '../../../managers/proxies/tabHistoryManagerProxy';
import { spaceTabManagerProxy } from '../../../managers/proxies/spaceTabManagerProxy';
import { TabHistoryManager } from '../../../managers/impl/tabHistoryManager';
import { TabSpaceRegistry } from '../../../managers/impl/tabSpaceRegistry';
import { WindowActiveSpaces } from '../../../managers/impl/windowActiveSpaces';
import { SidebarSessionKeys } from '../../../utils/sidebarSessionKeys';
import { SpaceLocalKeys } from '../../../utils/spaceLocalKeys';
import { spaceManagerProxy } from '../../../managers/proxies/spaceManagerProxy';
import { getWorkerStartId } from '../backgroundHooks';
import { resolveSpace, resolveTabId, waitFor } from '../stepHelpers';
import { createTestBookmark, createTestPinnedSite, createTestSpace, TEST_SPACE_VIDEO_NAME, TEST_SPACE_WORK_NAME, testUrl } from '../fixtures';
import { actionStep, activateTabNative, assertStep, closeTesterWindow, navigateTabHistory, openAudioTab, openBookmarkTab, openPageForTester, openPinnedTab, openRegularTab, pause, playTestAudio, stopTestAudio, switchSpaceVerified } from '../actions';
import { assertAudioListIncludes, assertBookmarkLoaded, assertPinnedLoaded, assertTabActive, assertTabAudible, assertTabInSpace } from '../assertions';

// The runner's pause/resume checkpoint (runner.ts) persists to
// chrome.storage.local rather than .session specifically because of this
// case: running it confirms that a "Reload" from chrome://extensions wipes
// .session, unlike a sidebar close/reopen. E.2 (full browser quit/relaunch)
// is left
// manual - not a storage problem this time, but that Chrome hands out new
// tab/window ids on restore, which this suite's refs (raw ids captured
// pre-pause) has no logic to re-resolve, unlike the real backup-matching
// code E.2 is actually meant to exercise.
export const E1_RELOAD_EXTENSION: TestCase = {
  id: 'E.1',
  title: 'Reload the extension (chrome://extensions -> reload)',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
    await createTestSpace(getCtx, { ref: 'spaceB', name: TEST_SPACE_VIDEO_NAME });
    await createTestBookmark(getCtx(), 'spaceA', 'E1 bookmark A', testUrl('e1-bookmark-a'), 'bmA');
    await createTestBookmark(getCtx(), 'spaceB', 'E1 bookmark B', testUrl('e1-bookmark-b'), 'bmB');
    await createTestPinnedSite(getCtx, 'E1 pin', testUrl('e1-pin'), 'pin');
  },
  steps: [
    ...switchSpaceVerified('spaceA'),
    openBookmarkTab({ bookmarkRef: 'bmA', url: testUrl('e1-bookmark-a'), spaceRef: 'spaceA', tabRef: 'tabA' }),
    ...switchSpaceVerified('spaceB'),
    openBookmarkTab({ bookmarkRef: 'bmB', url: testUrl('e1-bookmark-b'), spaceRef: 'spaceB', tabRef: 'tabB' }),
    openPinnedTab({ pinRef: 'pin', url: testUrl('e1-pin'), tabRef: 'tabPin' }),
    assertBookmarkLoaded('bmA', true),
    assertBookmarkLoaded('bmB', true),
    assertPinnedLoaded('pin', true),

    openPageForTester({ url: 'chrome://extensions', ref: 'extensionsTab' }),
    pause(
      'Manual step: reload the extension',
      [
        'In the `chrome://extensions` tab that just opened, find this extension and click its **"Reload"** button (circular arrow icon).',
        'Reopen the sidebar panel to resume.',
      ],
      { external: 'reload-extension' }
    ),

    // Same browser session, so Chrome keeps the tab ids stable across an
    // extension reload - associations should resolve exactly as before.
    assertBookmarkLoaded('bmA', true),
    assertBookmarkLoaded('bmB', true),
    assertPinnedLoaded('pin', true),
    assertTabInSpace('tabA', 'spaceA'),
    assertTabInSpace('tabB', 'spaceB'),
  ],
};

/**
 * Read background's own history for this window and check what Previous would
 * go back to, before actually pressing it.
 *
 * Without this, a failed "audioTab is active" assertion has three possible
 * causes that look identical: the history was never restored after the
 * restart, it was restored but points somewhere else, or navigation itself is
 * broken. This separates the first two by naming what background actually
 * holds.
 */
function assertPreviousHistoryEntry(tabRef: string): TestStep
{
  return {
    kind: 'assert',
    label: `Background's history has "${tabRef}" as the previous entry`,
    run: async (ctx) =>
    {
      const tabId = resolveTabId(ctx, tabRef);
      const history = await tabHistoryManagerProxy.getHistoryDetails(ctx.windowId);
      // getHistoryDetails lists `before` most recent first (the order the
      // Previous dropdown shows), so the entry Previous goes to is the first
      const previous = history.before[0];

      if (!previous)
      {
        throw new Error(`background has no earlier entry for this window (currentIndex ${history.currentIndex}, `
          + `${history.before.length} before / ${history.after.length} after), so Previous has nowhere to go. `
          + 'An empty history here means load() did not restore it - most likely the extension was reloaded rather than the worker stopped');
      }

      if (previous.tabId !== tabId)
      {
        // Oldest first, with the current position marked: `before` is
        // reversed back into stack order so the listing reads left to right
        const describe = (item: { index: number; tabId: number; title: string }) => `${item.index}:${item.tabId} "${item.title}"`;
        const entries = [
          ...[...history.before].reverse().map(describe),
          `${history.currentIndex}: (current)`,
          ...history.after.map(describe),
        ].join(', ');
        throw new Error(`expected the previous entry to be tab ${tabId}, got ${previous.tabId} ("${previous.title}"). `
          + `Full history, oldest first: [${entries}]`);
      }
    },
  };
}

// E.3 - a cold start of the service worker, which is the only time each
// manager's load() runs and refills its in-memory state from session storage.
//
// Why this case exists at all: step 4 of
// docs/decisions/2026-07-30-shared-storage-multiple-writers.md moved both
// TabHistoryManager and LastAudibleTracker out of background.ts, and
// LastAudibleTracker now has to be constructed AFTER TabHistoryManager because
// it holds one. A wiring mistake there is invisible while the worker stays
// warm, since the in-memory maps are already populated.
//
// Why E.1 is not a substitute: "Reload" from chrome://extensions is a fresh
// extension load and wipes chrome.storage.session with it. The runner's own
// resume checkpoint lives in storage.local for exactly that reason (see E.1's
// comment above). Nothing would be left to repopulate, so the case would
// pass whether load() worked or not. Stopping the worker leaves session
// storage alone, which is the condition this case needs - and step 1 after the
// pause checks that assumption rather than trusting it.
//
// Why playback has to be STOPPED before the restart: getAudioTabLists rebuilds
// playingTabIds from each tab's live `audible` flag, so a still-playing tab
// would show up even if the tracker had lost everything. Only a silent tab can
// appear, via historyTabIds, purely because load() restored the list.
export const E3_SERVICE_WORKER_RESTART: TestCase = {
  id: 'E.3',
  title: 'Service worker restart repopulates tab history and audible tracking (needs the driver or a person)',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
    await createTestSpace(getCtx, { ref: 'spaceB', name: TEST_SPACE_VIDEO_NAME });
  },
  steps: [
    ...switchSpaceVerified('spaceA'),
    openRegularTab({ url: testUrl('e3-tab1'), spaceRef: 'spaceA', tabRef: 'tab1' }),
    activateTabNative('tab1'),

    ...switchSpaceVerified('spaceB'),
    // The DEV-only tone page, which the steps below start and stop (see
    // AudioTestPage)
    openAudioTab({ spaceRef: 'spaceB', tabRef: 'audioTab' }),

    actionStep('Start audio playback in the tone tab', playTestAudio('audioTab'), {
      steps: [
        'Switch to the newly opened test tone tab in Chrome.',
        'Click **"Play"** and let it play for a second or two (unmuted - a muted tab does not count as audible).',
        'Come back to the sidebar and click **"Resume"** below.',
      ],
    }),
    assertTabAudible('audioTab', true),

    // The tab stays open - it has to survive into the restart
    actionStep('Stop audio playback in the tone tab', stopTestAudio('audioTab'), {
      steps: [
        'Switch back to the test tone tab and click **"Stop"**, so the tab goes silent.',
        'Leave the tab open - it has to survive into the restart.',
        'Come back to the sidebar and click **"Resume"** below.',
      ],
    }),
    assertTabAudible('audioTab', false),

    // The tracker keeps a silent tab in its list (nothing clears it until the
    // tab closes), so the audio dropdown should still offer it. Checking here
    // as well as after the restart separates "the tracker never had it" from
    // "load() failed to bring it back".
    assertAudioListIncludes(['audioTab']),

    // Leaves history as [tab1, audioTab, tab3] with tab3 current, so one step
    // back after the restart is audioTab.
    ...switchSpaceVerified('spaceA'),
    openRegularTab({ url: testUrl('e3-tab3'), spaceRef: 'spaceA', tabRef: 'tab3' }),
    activateTabNative('tab3'),
    assertTabActive('tab3'),

    // Its own window, not a tab here: tab history is kept per window, so a tab
    // in this window would change what Previous goes back to.
    openPageForTester({ url: 'chrome://serviceworker-internals', ref: 'workerWindow', inNewWindow: true }),
    pause(
      'Manual step: stop the service worker (do NOT reload the extension)',
      [
        // Stopped from chrome://serviceworker-internals rather than DevTools:
        // DevTools on an extension worker has no Stop button, and while it
        // is attached it keeps the worker alive, so idling out never happens.
        `In the window that just opened, find the entry whose Script is **chrome-extension://${chrome.runtime.id}/background.js** and click its **"Stop"** button.`,
        // Another copy of this sidebar in the same Chrome has an entry of its
        // own, and stopping that one leaves this extension's worker running
        `Match the extension id, not the name: search the page for **${chrome.runtime.id}**. Another copy of this sidebar (an older unpacked build or the store version) has an entry of its own, and stopping that one does nothing here.`,
        'If that entry already shows **Running Status: STOPPED** (only a **"Start"** button), the worker has idled out and this step is done. Close any DevTools window open on the worker first - it keeps the worker running.',
        'Do NOT click **"Unregister"** - it removes the worker\'s registration, which a stop does not. Do NOT reload the extension from chrome://extensions either - that is a fresh extension load and clears chrome.storage.session, which is exactly what this case needs kept.',
        'Come back to this window by clicking inside the sidebar, not a tab, and click **"Resume"** below.',
      ],
      { external: 'stop-service-worker' }
    ),
    // The first proxy call wakes the worker, which runs load() on every
    // manager before the router dispatches anything. Reading the history
    // before pressing Previous says whether load() restored it, separately
    // from whether navigation works.
    assertPreviousHistoryEntry('audioTab'),
    navigateTabHistory('prev'),
    assertTabActive('audioTab'),

    // Same restart, the other manager. The tab is silent, so the only way it
    // can be listed is LastAudibleTracker.load() having restored the list -
    // which also means the construction order held, since this call reaches
    // through the tracker into the history manager for its sort order.
    assertAudioListIncludes(['audioTab']),

    // Closed last, not straight after the pause: closing a window moves
    // Chrome's focus back to this one, and everything above is measuring this
    // window's tab activity.
    closeTesterWindow('workerWindow'),
  ],
};

// =============================================================================
// E.4 - a closed window leaves nothing behind in session storage
// =============================================================================

// Session storage keys the background managers write per window. Read
// straight from storage on purpose: the in-memory maps already dropped a
// closed window, and the leak was only ever in the stored copy, which load()
// reads back after a service worker restart.
const TAB_HISTORY_KEY = TabHistoryManager.STORAGE_KEY;
const TAB_SPACES_KEY = TabSpaceRegistry.STORAGE_KEY;
const windowStateKey = (windowId: number) => `${WindowActiveSpaces.STORAGE_KEY_PREFIX}${windowId}`;

// How long background gets to finish its windows.onRemoved cleanup
const WINDOW_CLEANUP_TIMEOUT_MS = 3000;

// A window id Chrome won't hand out during the run, for E.5's keys that must
// survive another window's cleanup
const E5_UNRELATED_WINDOW_ID = 999999999;

/**
 * Which of the three per-window session entries still name this window. Each
 * manager stores its own shape: the history and the registry are arrays of
 * [windowId, ...] pairs under one key, the active space is one key per window.
 */
async function sessionEntriesForWindow(windowId: number): Promise<string[]>
{
  const stored = await chrome.storage.session.get([TAB_HISTORY_KEY, TAB_SPACES_KEY, windowStateKey(windowId)]);
  const found: string[] = [];

  // Check each whole-map key for a pair whose first item is this window
  for (const key of [TAB_HISTORY_KEY, TAB_SPACES_KEY])
  {
    const pairs = stored[key] as Array<[number, unknown]> | undefined;
    if (pairs?.some(([id]) => id === windowId)) found.push(key);
  }

  if (stored[windowStateKey(windowId)] !== undefined) found.push(windowStateKey(windowId));
  return found;
}

/** Opens a second window on a test page, unfocused so this window keeps its sidebar in front. */
function openSecondWindow(windowRef: string, tabRef: string, url: string): TestStep
{
  return actionStep(`Open a second window on ${url}`, async (ctx) =>
  {
    const window = await chrome.windows.create({ url, focused: false });
    const tabId = window?.tabs?.[0]?.id;
    if (window?.id === undefined || tabId === undefined) throw new Error(`could not open a window on ${url}`);
    ctx.refs.set(windowRef, window.id);
    ctx.refs.set(tabRef, tabId);
  });
}

// E.4 - when a window closes, background drops its tab history, its tab-space
// registry entries and its active space from session storage, not only from
// memory. Before the fix, the stored copies stayed. A service worker restart,
// which MV3 does whenever the worker idles, then loaded the closed window
// back, and nothing ever removed it again, since the window's onRemoved had
// already fired. See Issue #1 in
// docs/test-reports/2026-12-09/code-audit-memory-resources-report-2026-12-09.md.
//
// The case checks storage right after the close rather than across a worker
// restart: the stored copy is what a restart would load, so this proves the
// same thing without needing the driver.
export const E4_CLOSED_WINDOW_SESSION_CLEANUP: TestCase = {
  id: 'E.4',
  title: 'A closed window leaves no state in session storage (opens a second window)',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
  },
  steps: [
    openSecondWindow('otherWindow', 'otherTab', testUrl('e4-other-window')),

    // Give each of the three managers an entry for the second window: the
    // active space and the registry through the same proxy calls the sidebar
    // makes, the history through Chrome's own activation of the new tab
    actionStep('Switch the second window to the test space and register its tab', async (ctx) =>
    {
      const windowId = ctx.refs.get('otherWindow') as number;
      const space = resolveSpace(ctx, 'spaceA');
      await spaceTabManagerProxy.setActiveSpace(windowId, space.id);
      await spaceTabManagerProxy.registerTab(windowId, resolveTabId(ctx, 'otherTab'), space.id);
    }),

    // Precondition: without all three entries, a pass below would prove nothing
    assertStep('Session storage holds the second window\'s history, registry entry and active space', async (ctx) =>
    {
      const windowId = ctx.refs.get('otherWindow') as number;
      const expected = [TAB_HISTORY_KEY, TAB_SPACES_KEY, windowStateKey(windowId)];
      await waitFor(
        async () => (await sessionEntriesForWindow(windowId)).length === expected.length,
        WINDOW_CLEANUP_TIMEOUT_MS,
        () => `expected session entries for window ${windowId} under ${expected.join(', ')} before closing it. `
          + 'A missing history entry means Chrome fired no onActivated for the new window\'s tab'
      );
    }),

    actionStep('Close the second window', async (ctx) =>
    {
      await chrome.windows.remove(ctx.refs.get('otherWindow') as number);
    }),

    assertStep('Session storage no longer names the closed window', async (ctx) =>
    {
      const windowId = ctx.refs.get('otherWindow') as number;
      let left: string[] = [];
      await waitFor(
        async () =>
        {
          left = await sessionEntriesForWindow(windowId);
          return left.length === 0;
        },
        WINDOW_CLEANUP_TIMEOUT_MS,
        () => `window ${windowId} is closed but still has session entries under: ${left.join(', ')}. `
          + 'A service worker restart would load these back into memory'
      );
    }),
  ],
};

// =============================================================================
// E.5 - a closed window's sidebar keys are removed from session storage
// =============================================================================

/**
 * The sidebar keys a window would have after its sidebar was used: a scroll
 * position for two spaces and the expanded state of its tab groups. The
 * values are made up; only the keys matter here.
 */
function sidebarKeysFor(windowId: number): Record<string, unknown>
{
  return {
    [SidebarSessionKeys.scrollTop(windowId, 'all')]: 120,
    [SidebarSessionKeys.scrollTop(windowId, 'e5-space')]: 40,
    [SidebarSessionKeys.tabGroupExpandedState(windowId)]: { 1: true },
  };
}

/** Which of `keys` are still in session storage. */
async function keysStillStored(keys: string[]): Promise<string[]>
{
  const stored = await chrome.storage.session.get(keys);
  return keys.filter(key => stored[key] !== undefined);
}

// E.5 - the sidebar saves a scroll position per space and the expanded state
// of its tab groups per window, in session storage. The sidebar isn't running
// when its window closes, so only background can remove them. Before the fix
// nothing did, and they piled up for every window until the browser
// restarted. See Issue #2 in
// docs/test-reports/2026-12-09/code-audit-memory-resources-report-2026-12-09.md.
//
// The second window's sidebar is never opened, so the case writes the keys
// itself, with the same key builders the sidebar uses. It also writes a set
// for a window id that doesn't exist and checks those stay: the cleanup must
// only remove the closed window's keys, and a made-up id keeps the case from
// touching this window's real scroll position.
export const E5_CLOSED_WINDOW_SIDEBAR_KEYS: TestCase = {
  id: 'E.5',
  title: 'A closed window\'s sidebar keys are removed from session storage (opens a second window)',
  steps: [
    openSecondWindow('otherWindow', 'otherTab', testUrl('e5-other-window')),

    actionStep('Write sidebar keys for the second window and for an unrelated window id', async (ctx) =>
    {
      const windowId = ctx.refs.get('otherWindow') as number;
      await chrome.storage.session.set({
        ...sidebarKeysFor(windowId),
        ...sidebarKeysFor(E5_UNRELATED_WINDOW_ID),
      });
    }),

    actionStep('Close the second window', async (ctx) =>
    {
      await chrome.windows.remove(ctx.refs.get('otherWindow') as number);
    }),

    assertStep('Session storage no longer has the closed window\'s sidebar keys', async (ctx) =>
    {
      const windowId = ctx.refs.get('otherWindow') as number;
      const keys = Object.keys(sidebarKeysFor(windowId));
      let left: string[] = [];
      try
      {
        await waitFor(
          async () =>
          {
            left = await keysStillStored(keys);
            return left.length === 0;
          },
          WINDOW_CLEANUP_TIMEOUT_MS,
          () => `window ${windowId} is closed but these sidebar keys are still in session storage: ${left.join(', ')}`
        );
      }
      finally
      {
        // Don't leave them behind for the next run when the check fails
        await chrome.storage.session.remove(keys);
      }
    }),

    assertStep('The unrelated window\'s sidebar keys are still there', async () =>
    {
      const keys = Object.keys(sidebarKeysFor(E5_UNRELATED_WINDOW_ID));
      try
      {
        const kept = await keysStillStored(keys);
        if (kept.length !== keys.length)
        {
          const removed = keys.filter(key => !kept.includes(key));
          throw new Error(`closing one window also removed another window's keys: ${removed.join(', ')}`);
        }
      }
      finally
      {
        await chrome.storage.session.remove(keys);
      }
    }),
  ],
};

// =============================================================================
// E.6 - background startup removes preferences of spaces that no longer exist
// =============================================================================

// A space id no space has: stands in for a space deleted before
// DeleteSpaceAction removed its preferences
const E6_DELETED_SPACE_ID = 'e6-deleted-space';

// The made-up folder id seeded for a space, so each space's values differ
const e6FolderId = (spaceId: string) => `folder_${spaceId}`;

// useChromeLocalStorage stores the record as a JSON string
async function readLastFolderRecord(): Promise<Record<string, string>>
{
  const key = SpaceLocalKeys.LAST_SELECTED_BOOKMARK_FOLDER_PER_SPACE;
  const raw = (await chrome.storage.local.get(key))[key];
  if (raw === undefined) return {};
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

async function writeLastFolderRecord(record: Record<string, string>): Promise<void>
{
  await chrome.storage.local.set({ [SpaceLocalKeys.LAST_SELECTED_BOOKMARK_FOLDER_PER_SPACE]: JSON.stringify(record) });
}

/** Which of a space's two preferences are in local storage: 'expanded', 'folder', both or neither. */
async function storedPreferences(spaceId: string): Promise<string[]>
{
  const expandedKey = SpaceLocalKeys.bookmarkExpandedState(spaceId);
  const expanded = (await chrome.storage.local.get(expandedKey))[expandedKey];
  const record = await readLastFolderRecord();

  const found: string[] = [];
  if (expanded !== undefined) found.push('expanded');
  if (record[spaceId] !== undefined) found.push('folder');
  return found;
}

/** Removes both preferences of these spaces, leaving the tester's own entries. */
async function removePreferences(spaceIds: string[]): Promise<void>
{
  await chrome.storage.local.remove(spaceIds.map(id => SpaceLocalKeys.bookmarkExpandedState(id)));

  const record = await readLastFolderRecord();
  for (const spaceId of spaceIds) delete record[spaceId];
  await writeLastFolderRecord(record);
}

// E.6 - SpaceManager.load() removes the preferences (expanded bookmark
// folders, last used "Add to Bookmark" folder) of every space that is no
// longer in the space list. Deletes from before DeleteSpaceAction cleaned up
// after itself left these behind in local storage, which a restart doesn't
// clear. See Issue #3 in
// docs/test-reports/2026-12-09/code-audit-memory-resources-report-2026-12-09.md.
//
// load() only runs when the service worker starts, so the case stops it, the
// same way as E.3. Deleting and undoing a space is covered by Test Runner
// section Z.
export const E6_STARTUP_PRUNES_DELETED_SPACE_PREFERENCES: TestCase = {
  id: 'E.6',
  title: 'Background startup removes preferences of deleted spaces (needs the driver or a person)',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
  },
  steps: [
    actionStep('Write preferences for the test space and for a space that no longer exists', async (ctx) =>
    {
      const spaceIds = [resolveSpace(ctx, 'spaceA').id, E6_DELETED_SPACE_ID];
      const record = await readLastFolderRecord();
      const writes: Record<string, unknown> = {};

      // One expanded folder and one remembered folder per space
      for (const spaceId of spaceIds)
      {
        writes[SpaceLocalKeys.bookmarkExpandedState(spaceId)] = { [e6FolderId(spaceId)]: true };
        record[spaceId] = e6FolderId(spaceId);
      }

      await chrome.storage.local.set(writes);
      await writeLastFolderRecord(record);
    }),

    // Precondition: without both sets stored, a pass below would prove nothing
    assertStep('Both spaces have their preferences stored', async (ctx) =>
    {
      for (const spaceId of [resolveSpace(ctx, 'spaceA').id, E6_DELETED_SPACE_ID])
      {
        const found = await storedPreferences(spaceId);
        if (found.length !== 2) throw new Error(`space ${spaceId} has only [${found.join(', ')}] stored after writing both preferences`);
      }
    }),

    // Read before the stop, so the step after it can tell whether the worker
    // really started again
    actionStep('Record the service worker\'s start id', async (ctx) =>
    {
      ctx.refs.set('workerStartIdBefore', await getWorkerStartId());
    }),

    // Its own window, so the sidebar in this window is left alone
    openPageForTester({ url: 'chrome://serviceworker-internals', ref: 'workerWindow', inNewWindow: true }),
    pause(
      'Manual step: stop the service worker (do NOT reload the extension)',
      [
        // Stopped from chrome://serviceworker-internals rather than DevTools:
        // DevTools on an extension worker has no Stop button, and while it
        // is attached it keeps the worker alive, so idling out never happens.
        `In the window that just opened, find the entry whose Script is **chrome-extension://${chrome.runtime.id}/background.js** and click its **"Stop"** button.`,
        // Another copy of this sidebar in the same Chrome has an entry of its
        // own, and stopping that one leaves this extension's worker running
        `Match the extension id, not the name: search the page for **${chrome.runtime.id}**. Another copy of this sidebar (an older unpacked build or the store version) has an entry of its own, and stopping that one does nothing here.`,
        'If that entry already shows **Running Status: STOPPED** (only a **"Start"** button), the worker has idled out and this step is done. Close any DevTools window open on the worker first - it keeps the worker running.',
        'Do NOT click **"Unregister"** - it removes the worker\'s registration, which a stop does not. Do NOT reload the extension from chrome://extensions either.',
        'Come back to this window by clicking inside the sidebar, and click **"Resume"** below.',
      ],
      { external: 'stop-service-worker' }
    ),

    // Without a real restart load() never ran again, and the check below would
    // fail for a reason that has nothing to do with the prune. An action
    // step, so a failure here ends the case instead of running that check.
    actionStep('The service worker started again', async (ctx) =>
    {
      const before = ctx.refs.get('workerStartIdBefore');
      const after = await getWorkerStartId();
      if (after === before)
      {
        throw new Error(`the service worker was not restarted: its start id is still ${after}. `
          + 'The stop at the pause did not stop it, or something (an open DevTools window on the worker) kept it running');
      }
    }),

    assertStep('After the restart, the deleted space\'s preferences are gone and the test space\'s remain', async (ctx) =>
    {
      const spaceId = resolveSpace(ctx, 'spaceA').id;
      try
      {
        // Background answers only after load() has finished, so the prune has
        // run once this returns (the start id check above already woke it)
        await spaceManagerProxy.getSpaces();

        let left: string[] = [];
        await waitFor(
          async () =>
          {
            left = await storedPreferences(E6_DELETED_SPACE_ID);
            return left.length === 0;
          },
          WINDOW_CLEANUP_TIMEOUT_MS,
          () => `the deleted space still has [${left.join(', ')}] stored after the restart. `
            + 'The worker did restart (step above), so SpaceManager.load() did not prune it. '
            + 'If the build has the prune, the extension may not have been reloaded since that build'
        );

        const kept = await storedPreferences(spaceId);
        if (kept.length !== 2)
        {
          throw new Error(`the startup prune also removed preferences of a space that exists: ${spaceId} has only [${kept.join(', ')}]`);
        }
      }
      finally
      {
        await removePreferences([spaceId, E6_DELETED_SPACE_ID]);
      }
    }),

    closeTesterWindow('workerWindow'),
  ],
};

export const SECTION_E_CASES: TestCase[] = [
  E1_RELOAD_EXTENSION,
  E3_SERVICE_WORKER_RESTART,
  E4_CLOSED_WINDOW_SESSION_CLEANUP,
  E5_CLOSED_WINDOW_SIDEBAR_KEYS,
  E6_STARTUP_PRUNES_DELETED_SPACE_PREFERENCES,
];
