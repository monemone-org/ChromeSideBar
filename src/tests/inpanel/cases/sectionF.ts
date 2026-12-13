// Section F - Regression check on pre-existing behavior.
// docs/test/tab-space-association-test-cases.md#section-f---regression-check-on-pre-existing-behavior

import { TestCase } from '../types';
import { createTestBookmark, createTestBookmarkInFolder, createTestSpace, createTestSubfolder, createTestSubfolderInFolder, TEST_SPACE_VIDEO_NAME, TEST_SPACE_WORK_NAME, testOtherDomainUrl, testUrl } from '../fixtures';
import { actionStep, activateTabNative, assertStep, closeTab, dragTabRowToSpaceIcon, moveBookmarkTabToTabs, openBookmarkTab, openFillerBookmarksUntilScrollable, openNewTabNative, openRegularTab, setFollowActiveTabMode, showActiveTab, sortTabsListByDomain, switchSpaceVerified } from '../actions';
import { SimulatedMouse, sleep, waitFor } from '../stepHelpers';
import { assertBookmarkLoaded, assertBookmarkRowExists, assertSidebarShowsSpace, assertTabExists, assertTabInSpace, assertTabInSpaceWithin, assertTabRowVisible } from '../assertions';

// F.1 - dragging a tab row onto a space in the space bar. The move that drop
// triggers (moveTabToSpace) already runs in Section A through moveTabSidebar,
// so what this case adds is the drag-and-drop wiring itself: SpaceBar.tsx's
// DragFormat.TAB drop handler. The drag is done with simulated pointer events
// through dnd-kit's own sensor (dragTabRowToSpaceIcon in actions.ts), and the
// runner checks where the tab ended up.
//
// spaceA gets exactly one tab, so "the only tab row" identifies it without
// relying on titles - every test tab is an example.com page with the same one.
export const F1_DRAG_TAB_TO_SPACE: TestCase = {
  id: 'F.1',
  title: 'Drag a tab onto another space in the space bar',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
    await createTestSpace(getCtx, { ref: 'spaceB', name: TEST_SPACE_VIDEO_NAME });
  },
  steps: [
    setFollowActiveTabMode('off'),
    ...switchSpaceVerified('spaceA'),
    openRegularTab({ url: testUrl('f1-tab'), spaceRef: 'spaceA', tabRef: 'tab' }),
    assertTabInSpace('tab', 'spaceA'),

    actionStep('Drag the tab row onto the other space\'s icon', dragTabRowToSpaceIcon({ tabRef: 'tab', spaceRef: 'spaceB' }), {
      steps: [
        `The sidebar is showing "${TEST_SPACE_WORK_NAME}", which has exactly one tab.`,
        `Drag that tab row onto the "${TEST_SPACE_VIDEO_NAME}" space icon in the space bar (hover an icon to see its name) and drop it there.`,
        'Click **"Resume"** below.',
      ],
    }),

    assertTabInSpace('tab', 'spaceB'),
  ],
};

// F.2 - "Move To Tabs" on a loaded bookmark row breaks the association and
// nothing else: the tab stays open, in the group it was already in.
export const F2_MOVE_BOOKMARK_TAB_TO_TABS: TestCase = {
  id: 'F.2',
  title: '"Move To Tabs" on a bookmark tab',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
    await createTestBookmark(getCtx(), 'spaceA', 'F2 bookmark', testUrl('f2-bookmark'), 'bm');
  },
  steps: [
    setFollowActiveTabMode('off'),
    ...switchSpaceVerified('spaceA'),
    openBookmarkTab({ bookmarkRef: 'bm', url: testUrl('f2-bookmark'), spaceRef: 'spaceA', tabRef: 'bmTab' }),
    assertBookmarkLoaded('bm', true),
    assertTabInSpace('bmTab', 'spaceA'),

    // The actual step under test.
    moveBookmarkTabToTabs('bm'),
    assertBookmarkLoaded('bm', false),
    assertTabExists('bmTab', true),
    assertTabInSpace('bmTab', 'spaceA'),
  ],
};

// F.3 - a brand-new tab joins the active space's group. openNewTabNative
// creates the tab with no grouping of its own, so the only thing that can put
// it in spaceB's group is background's chrome.tabs.onCreated listener - the
// same path Cmd+T takes. That listener queues the tab rather than grouping it
// inline, hence the polling assertion.
export const F3_NEW_TAB_JOINS_ACTIVE_SPACE: TestCase = {
  id: 'F.3',
  title: 'A brand-new tab joins the active space\'s group',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
    await createTestSpace(getCtx, { ref: 'spaceB', name: TEST_SPACE_VIDEO_NAME });
  },
  steps: [
    setFollowActiveTabMode('off'),
    ...switchSpaceVerified('spaceB'),

    // The actual step under test.
    openNewTabNative({ url: testUrl('f3-new-tab'), tabRef: 'newTab' }),
    assertTabInSpaceWithin('newTab', 'spaceB', 3000),
  ],
};

// F.4 - C.2a (bookmark) three folders deep. The bookmark sits in
// level1 > level2 > level3, all collapsed, in the space the sidebar isn't
// showing, so "Show active tab" has to switch space and expand every ancestor
// folder before it can scroll to the row. Filler bookmarks are prepended to
// spaceB's own folder, pushing level1 below the fold (see C.1e).
export const F4_SHOW_ACTIVE_TAB_DEEPLY_NESTED: TestCase = {
  id: 'F.4',
  title: '"Show active tab" on a bookmark tab three collapsed folders deep',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
    await createTestSpace(getCtx, { ref: 'spaceB', name: TEST_SPACE_VIDEO_NAME });
    await createTestSubfolder(getCtx(), 'spaceB', 'F4 level 1', 'level1');
    await createTestSubfolderInFolder(getCtx(), 'level1', 'F4 level 2', 'level2');
    await createTestSubfolderInFolder(getCtx(), 'level2', 'F4 level 3', 'level3');
    await createTestBookmarkInFolder(getCtx(), 'level3', 'F4 bookmark', testUrl('f4-bookmark'), 'bm');
  },
  steps: [
    setFollowActiveTabMode('off'),
    ...switchSpaceVerified('spaceA'),
    openRegularTab({ url: testUrl('f4-tabA'), spaceRef: 'spaceA', tabRef: 'tabA' }),
    activateTabNative('tabA'),

    ...switchSpaceVerified('spaceB'),
    openFillerBookmarksUntilScrollable('spaceB'),
    openBookmarkTab({ bookmarkRef: 'bm', url: testUrl('f4-bookmark'), spaceRef: 'spaceB', tabRef: 'bmTab' }),
    activateTabNative('bmTab'),
    // Precondition: the folders are still collapsed, so the row isn't rendered.
    assertBookmarkRowExists('bmTab', false),

    ...switchSpaceVerified('spaceA'),
    assertSidebarShowsSpace('spaceA'),

    // The actual step under test.
    showActiveTab(),
    assertSidebarShowsSpace('spaceB'),
    assertTabRowVisible('bmTab', true),
  ],
};

// F.5 - a sort of the Tabs list reads the tab list again once, at the end,
// not after every tab it moves. While a batch (sort, close several) runs,
// useTabs skips the refetch its tab listeners would schedule, and does one
// fetch when the batch is done. See Issue #4 in
// docs/test-reports/2026-12-09/code-audit-memory-resources-report-2026-12-09.md:
// the listeners kept the windowId of their first render, which is undefined
// until SpacesContext knows the window, so the skip never matched.
//
// Each move is slowed down past useTabs' 50 ms debounce, so a refetch the
// listeners do schedule has time to run between two moves and gets counted.
// Without the delay the debounce merges them into one, which is why nobody
// noticed. The tabs alternate between two domains so the sort really moves
// them.

// Longer than useTabs' 50 ms debounce of its tab listeners
const F5_MOVE_DELAY_MS = 80;
// Fewer moves than this and a broken skip would not stand out from the one
// fetch at the end
const F5_MIN_MOVES = 3;
// The fetch at the end, plus one for a move event that arrives just after it
const F5_MAX_REFETCHES = 2;
const F5_TAB_REFS = ['tab1', 'tab2', 'tab3', 'tab4', 'tab5', 'tab6'];

/**
 * Counts, while a sort runs, how often the Tabs list reads the window's tabs
 * again (useTabs' fetchTabs: chrome.tabs.query({ currentWindow: true }) with
 * a callback) and how many tabs of the window moved. Also slows each
 * chrome.tabs.move down by F5_MOVE_DELAY_MS. Only this page's chrome.tabs is
 * changed, and restore() puts it back.
 */
class TabListRefetchProbe
{
  refetches = 0;
  moves = 0;

  readonly #windowId: number;
  #originalQuery: typeof chrome.tabs.query | null = null;
  #originalMove: typeof chrome.tabs.move | null = null;
  readonly #onMoved = (_tabId: number, info: chrome.tabs.TabMoveInfo) =>
  {
    if (info.windowId === this.#windowId) this.moves++;
  };

  constructor(windowId: number)
  {
    this.#windowId = windowId;
  }

  install(): void
  {
    const tabsApi = chrome.tabs as unknown as Record<string, unknown>;
    const originalQuery = chrome.tabs.query;
    const originalMove = chrome.tabs.move;
    this.#originalQuery = originalQuery;
    this.#originalMove = originalMove;

    const countingQuery = (queryInfo: chrome.tabs.QueryInfo, callback?: (tabs: chrome.tabs.Tab[]) => void) =>
    {
      // Only fetchTabs' exact call: other code queries with a promise or other keys
      const keys = Object.keys(queryInfo);
      if (callback && keys.length === 1 && queryInfo.currentWindow === true) this.refetches++;
      const query = originalQuery as (...args: unknown[]) => unknown;
      return callback ? query.call(chrome.tabs, queryInfo, callback) : query.call(chrome.tabs, queryInfo);
    };

    const slowMove = (tabIds: number | number[], props: chrome.tabs.MoveProperties, callback?: (result: unknown) => void) =>
    {
      const move = originalMove as (...args: unknown[]) => unknown;
      if (!callback)
      {
        return (move.call(chrome.tabs, tabIds, props) as Promise<unknown>)
          .then(async (result) => { await sleep(F5_MOVE_DELAY_MS); return result; });
      }
      return move.call(chrome.tabs, tabIds, props, (result: unknown) => setTimeout(() => callback(result), F5_MOVE_DELAY_MS));
    };

    tabsApi.query = countingQuery;
    tabsApi.move = slowMove;
    // If Chrome ever makes these read-only, say so rather than measure nothing
    if (chrome.tabs.query !== (countingQuery as unknown) || chrome.tabs.move !== (slowMove as unknown))
    {
      this.restore();
      throw new Error('could not replace chrome.tabs.query / chrome.tabs.move in this page, so the refetches cannot be counted');
    }

    chrome.tabs.onMoved.addListener(this.#onMoved);
  }

  restore(): void
  {
    const tabsApi = chrome.tabs as unknown as Record<string, unknown>;
    if (this.#originalQuery) tabsApi.query = this.#originalQuery;
    if (this.#originalMove) tabsApi.move = this.#originalMove;
    this.#originalQuery = null;
    this.#originalMove = null;
    chrome.tabs.onMoved.removeListener(this.#onMoved);
  }
}

export const F5_SORT_REFETCHES_ONCE: TestCase = {
  id: 'F.5',
  title: 'Sorting the Tabs list reads the tab list again once, not after every move',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
  },
  steps: [
    ...switchSpaceVerified('spaceA'),
    // Alternating domains, so the sort has to move tabs to bring each domain together
    ...F5_TAB_REFS.map((tabRef, i) => openRegularTab({
      url: i % 2 === 0 ? testOtherDomainUrl(`f5-${tabRef}`) : testUrl(`f5-${tabRef}`),
      spaceRef: 'spaceA',
      tabRef,
    })),

    // A page still loading during the sort sends tab updates of its own,
    // which would add refetches that have nothing to do with the sort
    actionStep('Wait until the test tabs have finished loading', async (ctx) =>
    {
      let loading: number[] = [];
      await waitFor(
        async () =>
        {
          const tabs = await Promise.all(F5_TAB_REFS.map(ref => chrome.tabs.get(ctx.refs.get(ref) as number)));
          loading = tabs.filter(t => t.status !== 'complete').map(t => t.id!);
          return loading.length === 0;
        },
        10000,
        () => `tabs [${loading.join(', ')}] were still loading after 10s`
      );
      // Let the Tabs list's own refetch for those updates run before counting starts
      await sleep(200);
    }),

    actionStep(`Sort the Tabs list, each tab move slowed by ${F5_MOVE_DELAY_MS}ms, and count the Tabs list's refetches`, async (ctx) =>
    {
      // The same click-through sort A.5d uses, run inside this step so the
      // probe is restored however it ends
      const sortStep = sortTabsListByDomain();
      if (sortStep.kind !== 'action') throw new Error('sortTabsListByDomain is no longer an action step');

      const probe = new TabListRefetchProbe(ctx.windowId);
      probe.install();
      try
      {
        await sortStep.run(ctx);
      }
      finally
      {
        probe.restore();
      }
      ctx.refs.set('f5Moves', probe.moves);
      ctx.refs.set('f5Refetches', probe.refetches);
    }),

    // Precondition: with only a move or two, a broken skip looks like a working one
    assertStep(`The sort moved at least ${F5_MIN_MOVES} tabs`, async (ctx) =>
    {
      const moves = ctx.refs.get('f5Moves') as number;
      if (moves < F5_MIN_MOVES) throw new Error(`the sort moved only ${moves} tab(s), too few to tell a refetch per move from one at the end`);
    }),

    assertStep(`The Tabs list read the tab list again at most ${F5_MAX_REFETCHES} times`, async (ctx) =>
    {
      const moves = ctx.refs.get('f5Moves') as number;
      const refetches = ctx.refs.get('f5Refetches') as number;
      if (refetches > F5_MAX_REFETCHES)
      {
        throw new Error(`the Tabs list read the tab list ${refetches} times during a sort that moved ${moves} tabs. `
          + 'Its tab listeners did not skip the refetch while the sort ran (useTabs\' batch skip)');
      }
    }),
  ],
};

// F.6 - clicking the magnifying glass button on the toolbar shows the search
// bar and puts the focus in its text box, so you can type straight away.
// Done with the real button (simulated mouse), as a person would.
const F6_SHOW_BUTTON = 'button[title="Show search bar"]';
const F6_HIDE_BUTTON = 'button[title="Hide search bar"]';
const F6_INPUT = 'input[placeholder="Filter by title or URL..."]';
// How long the focus has to arrive after the text box is shown
const F6_FOCUS_TIMEOUT_MS = 1000;

/** Describes the focused element for a failure message. */
function describeFocus(): string
{
  const el = document.activeElement;
  if (!el || el === document.body) return 'nothing (the page body)';
  const title = el.getAttribute('title') ?? el.getAttribute('aria-label') ?? el.getAttribute('placeholder');
  return `<${el.tagName.toLowerCase()}>${title ? ` "${title}"` : ''}`;
}

/** Clicks the toolbar's magnifying glass button, waiting for the search bar to show or hide. */
async function clickSearchBarToggle(selector: string, shown: boolean): Promise<void>
{
  const button = document.querySelector<HTMLElement>(selector);
  if (!button) throw new Error(`the toolbar has no ${selector} button`);
  await new SimulatedMouse().click(button, 'the toolbar\'s magnifying glass button');
  await waitFor(
    () => (document.querySelector(F6_INPUT) !== null) === shown,
    2000,
    () => `the search bar did not ${shown ? 'show' : 'hide'} after clicking the magnifying glass button`
  );
}

export const F6_SEARCH_BUTTON_FOCUSES_INPUT: TestCase = {
  id: 'F.6',
  title: 'The magnifying glass button shows the search bar with the focus in its text box',
  steps: [
    // Precondition: the search bar starts hidden, and nothing in it has focus
    actionStep('Hide the search bar if it is showing', async (ctx) =>
    {
      const wasShown = document.querySelector(F6_HIDE_BUTTON) !== null;
      ctx.refs.set('f6WasShown', wasShown);
      if (wasShown) await clickSearchBarToggle(F6_HIDE_BUTTON, false);
      (document.activeElement as HTMLElement | null)?.blur();
    }),

    actionStep('Click the magnifying glass button on the toolbar', async () =>
    {
      await clickSearchBarToggle(F6_SHOW_BUTTON, true);
    }),

    assertStep('The search text box has the focus', async () =>
    {
      await waitFor(
        () => document.activeElement !== null && document.activeElement === document.querySelector(F6_INPUT),
        F6_FOCUS_TIMEOUT_MS,
        () => `the search text box showed, but the focus is on ${describeFocus()}`
      );
    }),

    // Leave the search bar the way the tester had it (hiding it clears its text)
    actionStep('Put the search bar back the way it was', async (ctx) =>
    {
      if (ctx.refs.get('f6WasShown') !== true && document.querySelector(F6_HIDE_BUTTON))
      {
        await clickSearchBarToggle(F6_HIDE_BUTTON, false);
      }
    }),
  ],
};

// F.7 - the Space header shows how many tabs are open in the Space: the tabs
// in its Chrome group that the Tabs list shows, plus the live bookmark tabs of
// the bookmarks in its folder (counted from the bookmark tree, so a bookmark
// tab outside the group still counts). Pinned-site tabs are not counted.
// The count is read from the header's [data-tab-count] element, after the
// Space name, as "(N tabs)". The header's "..." menu has a "Show Tab Count"
// item that turns it on and off for every Space. A Space with no open tabs
// shows no count at all.
const F7_HEADER_MENU_BUTTON = 'button[aria-label="Space options"]';
const F7_SHOW_COUNT_KEY = 'sidebar-show-space-tab-count';
const F7_MENU_ITEM = 'Show Tab Count';
const F7_COUNT_TIMEOUT_MS = 3000;

/** The tab count the Space header shows, or why there isn't one. */
function readSpaceHeaderCount(): { count?: number; problem?: string }
{
  const header = document.querySelector(F7_HEADER_MENU_BUTTON)?.parentElement;
  if (!header) return { problem: 'the Space header (with its "Space options" button) is not in the sidebar' };
  const countEl = header.querySelector('[data-tab-count]');
  if (!countEl) return { problem: 'the Space header shows no tab count' };
  const match = /\((\d+) tabs?\)/.exec(countEl.textContent ?? '');
  if (!match) return { problem: `the Space header's count reads "${countEl.textContent}", not "(N tabs)"` };
  return { count: Number(match[1]) };
}

function assertSpaceHeaderCount(expected: number, why: string)
{
  return assertStep(`The Space header shows (${expected} tab${expected === 1 ? '' : 's'}) - ${why}`, async () =>
  {
    let last: { count?: number; problem?: string } = {};
    await waitFor(
      () =>
      {
        last = readSpaceHeaderCount();
        return last.count === expected;
      },
      F7_COUNT_TIMEOUT_MS,
      () => last.problem ?? `the Space header shows (${last.count}), expected (${expected})`
    );
  });
}

/** Opens the Space header's "..." menu and clicks "Show Tab Count". */
async function clickShowTabCountMenuItem(): Promise<void>
{
  const mouse = new SimulatedMouse();
  const button = document.querySelector<HTMLElement>(F7_HEADER_MENU_BUTTON);
  if (!button) throw new Error('the Space header has no "Space options" button');
  await mouse.click(button, 'the Space header\'s "..." button');

  // Menu items are divs (MenuBase's Item); the item is the div whose own text
  // is the label. The menu first renders past the panel's edge and moves
  // itself into view on the next render (see sortTabsListByDomain), so wait
  // until the item is where a click would land on it.
  let found = false;
  const item = await waitFor(
    () =>
    {
      const candidate = [...document.querySelectorAll<HTMLElement>('div.cursor-pointer')].find(d => d.textContent?.trim() === F7_MENU_ITEM);
      found = candidate !== undefined;
      if (!candidate) return undefined;
      const { x, y } = SimulatedMouse.centerOf(candidate);
      const hit = document.elementFromPoint(x, y);
      return hit && candidate.contains(hit) ? candidate : undefined;
    },
    2000,
    () => found
      ? `the "${F7_MENU_ITEM}" menu item never came on screen after opening the Space header's menu`
      : `the "${F7_MENU_ITEM}" item is not in the Space header's menu`
  );
  await mouse.click(item, `the "${F7_MENU_ITEM}" menu item`);
}

export const F7_SPACE_HEADER_TAB_COUNT: TestCase = {
  id: 'F.7',
  title: 'The Space header shows the number of open tabs, live bookmark tabs included',
  setup: async (getCtx) =>
  {
    await createTestSpace(getCtx, { ref: 'spaceA', name: TEST_SPACE_WORK_NAME });
    await createTestBookmark(getCtx(), 'spaceA', 'F7 bookmark', testUrl('f7-bookmark'), 'bm');
  },
  steps: [
    // The count can be turned off from the menu; start with it on, and
    // remember the tester's choice for the last step
    actionStep('Turn the tab count on', async (ctx) =>
    {
      const stored = (await chrome.storage.local.get(F7_SHOW_COUNT_KEY))[F7_SHOW_COUNT_KEY];
      ctx.refs.set('f7StoredSetting', stored === undefined ? null : stored);
      await chrome.storage.local.set({ [F7_SHOW_COUNT_KEY]: JSON.stringify(true) });
    }),

    ...switchSpaceVerified('spaceA'),
    openRegularTab({ url: testUrl('f7-tab-one'), spaceRef: 'spaceA', tabRef: 'tabOne' }),
    openRegularTab({ url: testUrl('f7-tab-two'), spaceRef: 'spaceA', tabRef: 'tabTwo' }),
    assertSpaceHeaderCount(2, 'two regular tabs'),

    openBookmarkTab({ bookmarkRef: 'bm', url: testUrl('f7-bookmark'), spaceRef: 'spaceA', tabRef: 'bmTab' }),
    assertBookmarkLoaded('bm', true),
    assertSpaceHeaderCount(3, 'a live bookmark tab counts too'),

    closeTab('tabOne'),
    assertSpaceHeaderCount(2, 'one regular tab closed'),

    closeTab('bmTab'),
    assertSpaceHeaderCount(1, 'the bookmark tab closed'),

    actionStep(`Turn the count off from the "..." menu ("${F7_MENU_ITEM}")`, async () =>
    {
      await clickShowTabCountMenuItem();
    }),
    assertStep('The Space header shows no tab count', async () =>
    {
      await waitFor(
        () => readSpaceHeaderCount().count === undefined,
        F7_COUNT_TIMEOUT_MS,
        () => `the Space header still shows (${readSpaceHeaderCount().count}) after turning the count off`
      );
    }),

    actionStep(`Turn the count back on from the "..." menu`, async () =>
    {
      await clickShowTabCountMenuItem();
    }),
    assertSpaceHeaderCount(1, 'turned back on'),

    actionStep('Put back the tester\'s tab count setting', async (ctx) =>
    {
      const stored = ctx.refs.get('f7StoredSetting');
      if (stored === null || stored === undefined) await chrome.storage.local.remove(F7_SHOW_COUNT_KEY);
      else await chrome.storage.local.set({ [F7_SHOW_COUNT_KEY]: stored });
    }),
  ],
};

export const SECTION_F_CASES: TestCase[] = [
  F1_DRAG_TAB_TO_SPACE,
  F2_MOVE_BOOKMARK_TAB_TO_TABS,
  F3_NEW_TAB_JOINS_ACTIVE_SPACE,
  F4_SHOW_ACTIVE_TAB_DEEPLY_NESTED,
  F5_SORT_REFETCHES_ONCE,
  F6_SEARCH_BUTTON_FOCUSES_INPUT,
  F7_SPACE_HEADER_TAB_COUNT,
];
