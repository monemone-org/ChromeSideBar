// Unit tests for DeleteSpaceAction
// Run from the Test Runner as section Z (dev mode only)

import { DeleteSpaceAction } from '../actions/deleteSpaceAction';
import { spaceManagerProxy } from '../managers/proxies/spaceManagerProxy';
import { Space } from '../contexts/SpacesContext';
import { toChromeColor } from '../utils/groupColors';
import { SpaceLocalKeys } from '../utils/spaceLocalKeys';
import { TestCase as RunnerTestCase } from './inpanel/types';
import { unitTestCase, withKeeperTab, withoutCasePrefix } from './testUtils';

// --- Types ---

interface SpaceShape
{
  id: string;
  name: string;
  color: string;
  icon: string;
  index: number;
}

interface TabShape
{
  url: string;
  group?: string;
}

interface TestCase
{
  name: string;
  spaces: Space[];
  deleteSpaceId: string;
  tabsInGroup: { url: string }[];   // Tabs to create in the space's Chrome group
  expectedSpacesAfterDo: SpaceShape[];
  expectedTabsAfterDo: TabShape[];   // Test tabs remaining after do
}

// --- Helpers ---

const SPACES_STORAGE_KEY = 'spaces';
const TEST_URL_PREFIX = 'https://example.com/space-test-';
const SETTLE_MS = 500;

function testUrl(n: number): string
{
  return `${TEST_URL_PREFIX}${n}`;
}

function settle(): Promise<void>
{
  return new Promise(resolve => setTimeout(resolve, SETTLE_MS));
}

function spaceToShape(space: Space, index: number): SpaceShape
{
  return {
    id: space.id,
    name: space.name,
    color: space.color,
    icon: space.icon,
    index,
  };
}

async function readSpacesFromStorage(): Promise<Space[]>
{
  const result = await chrome.storage.local.get([SPACES_STORAGE_KEY]);
  return result[SPACES_STORAGE_KEY] || [];
}

function spacesToShapes(spaces: Space[]): SpaceShape[]
{
  return spaces.map((s, i) => spaceToShape(s, i));
}

function spaceShapesEqual(
  expected: SpaceShape[],
  actual: SpaceShape[]
): { equal: boolean; diff?: string }
{
  if (expected.length !== actual.length)
  {
    return {
      equal: false,
      diff: `space count: expected ${expected.length}, got ${actual.length}`,
    };
  }
  for (let i = 0; i < expected.length; i++)
  {
    const e = expected[i];
    const a = actual[i];
    const p = `[${i}] `;

    if (e.id !== a.id)
    {
      return { equal: false, diff: `${p}id: expected "${e.id}", got "${a.id}"` };
    }
    if (e.name !== a.name)
    {
      return { equal: false, diff: `${p}name: expected "${e.name}", got "${a.name}"` };
    }
    if (e.color !== a.color)
    {
      return { equal: false, diff: `${p}color: expected "${e.color}", got "${a.color}"` };
    }
    if (e.icon !== a.icon)
    {
      return { equal: false, diff: `${p}icon: expected "${e.icon}", got "${a.icon}"` };
    }
  }
  return { equal: true };
}

function formatSpaceShapes(shapes: SpaceShape[]): string
{
  if (shapes.length === 0) return '    (empty)';
  return shapes.map((s, i) =>
  {
    return `    [${i}] "${s.name}" (id=${s.id}, color=${s.color}, icon=${s.icon})`;
  }).join('\n');
}

async function getTestTabState(
  windowId: number,
  keeperTabId: number
): Promise<TabShape[]>
{
  const allTabs = await chrome.tabs.query({ windowId });
  const testTabs = allTabs
    .filter(t => t.id !== keeperTabId && t.url?.startsWith(TEST_URL_PREFIX))
    .sort((a, b) => a.index - b.index);

  const groups = await chrome.tabGroups.query({ windowId });
  const groupTitleMap = new Map<number, string>();
  for (const g of groups)
  {
    groupTitleMap.set(g.id, g.title || '');
  }

  return testTabs.map(tab =>
  {
    const shape: TabShape = { url: tab.url! };
    if (tab.groupId && tab.groupId !== -1)
    {
      shape.group = groupTitleMap.get(tab.groupId);
    }
    return shape;
  });
}

function tabShapesEqual(
  expected: TabShape[],
  actual: TabShape[]
): { equal: boolean; diff?: string }
{
  if (expected.length !== actual.length)
  {
    return {
      equal: false,
      diff: `tab count: expected ${expected.length}, got ${actual.length}`,
    };
  }
  for (let i = 0; i < expected.length; i++)
  {
    const e = expected[i];
    const a = actual[i];
    const p = `[${i}] `;

    if (e.url !== a.url)
    {
      return { equal: false, diff: `${p}url: expected "${e.url}", got "${a.url}"` };
    }
    if ((e.group ?? '') !== (a.group ?? ''))
    {
      return { equal: false, diff: `${p}group: expected "${e.group ?? '(none)'}", got "${a.group ?? '(none)'}"` };
    }
  }
  return { equal: true };
}

function formatTabShapes(shapes: TabShape[]): string
{
  if (shapes.length === 0) return '    (empty)';
  return shapes.map((s, i) =>
  {
    const parts = [s.url.replace(TEST_URL_PREFIX, '#')];
    if (s.group) parts.push(`group="${s.group}"`);
    return `    [${i}] ${parts.join(' ')}`;
  }).join('\n');
}

// --- Per-space preferences ---
//
// Each space has two preferences in local storage: which bookmark folders are
// expanded, and the folder "Add to Bookmark" last used. Deleting a space must
// remove both (they survive restarts, so nothing else would), and undo must
// bring them back. Every case below seeds both for each of its spaces and
// checks them after do() and after undo().

// The made-up folder id seeded for a space, so each space's values differ
function seededFolderId(spaceId: string): string
{
  return `folder_${spaceId}`;
}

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

// Adds the test spaces' entries to the record, keeping the tester's own
async function seedSpacePrefs(spaceIds: string[]): Promise<void>
{
  const record = await readLastFolderRecord();
  const writes: Record<string, unknown> = {};

  // One expanded folder and one remembered folder per space
  for (const spaceId of spaceIds)
  {
    writes[SpaceLocalKeys.bookmarkExpandedState(spaceId)] = { [seededFolderId(spaceId)]: true };
    record[spaceId] = seededFolderId(spaceId);
  }

  await chrome.storage.local.set(writes);
  await writeLastFolderRecord(record);
}

/**
 * Checks that the spaces in `kept` still have their seeded preferences and
 * the ones in `removed` have none. Returns what is wrong, or undefined.
 */
async function checkSpacePrefs(kept: string[], removed: string[]): Promise<string | undefined>
{
  const expandedKeys = [...kept, ...removed].map(id => SpaceLocalKeys.bookmarkExpandedState(id));
  const expanded = await chrome.storage.local.get(expandedKeys);
  const record = await readLastFolderRecord();
  const problems: string[] = [];

  // Each kept space has both of its seeded values
  for (const spaceId of kept)
  {
    const state = expanded[SpaceLocalKeys.bookmarkExpandedState(spaceId)] as Record<string, boolean> | undefined;
    if (state?.[seededFolderId(spaceId)] !== true) problems.push(`${spaceId}: expanded state missing`);
    if (record[spaceId] !== seededFolderId(spaceId)) problems.push(`${spaceId}: last used folder missing`);
  }

  // Each removed space has neither
  for (const spaceId of removed)
  {
    if (expanded[SpaceLocalKeys.bookmarkExpandedState(spaceId)] !== undefined) problems.push(`${spaceId}: expanded state still stored`);
    if (spaceId in record) problems.push(`${spaceId}: last used folder still stored`);
  }

  return problems.length > 0 ? problems.join('; ') : undefined;
}

// Removes the test spaces' preferences, leaving the tester's own entries
async function clearSpacePrefs(spaceIds: string[]): Promise<void>
{
  await chrome.storage.local.remove(spaceIds.map(id => SpaceLocalKeys.bookmarkExpandedState(id)));

  const record = await readLastFolderRecord();
  for (const spaceId of spaceIds) delete record[spaceId];
  await writeLastFolderRecord(record);
}

// --- Test Space Definitions ---

function makeSpace(n: number, overrides?: Partial<Space>): Space
{
  return {
    id: `space_test_${n}`,
    name: `TestSpace${n}`,
    icon: '🧪',
    color: 'blue',
    bookmarkFolderPath: '',
    ...overrides,
  };
}

// --- Test Cases ---

const TEST_CASES: TestCase[] = [

  // Case 1: Space with no tabs in group (metadata-only)
  {
    name: 'Case 1: Space with no tabs',
    spaces: [makeSpace(1)],
    deleteSpaceId: 'space_test_1',
    tabsInGroup: [],
    expectedSpacesAfterDo: [],
    expectedTabsAfterDo: [],
  },

  // Case 2: Space with tabs in group
  {
    name: 'Case 2: Space with tabs',
    spaces: [makeSpace(1)],
    deleteSpaceId: 'space_test_1',
    tabsInGroup: [
      { url: testUrl(1) },
      { url: testUrl(2) },
    ],
    expectedSpacesAfterDo: [],
    expectedTabsAfterDo: [],
  },

  // Case 3: Space with specific color/icon
  {
    name: 'Case 3: Space with color and icon',
    spaces: [makeSpace(1, { color: 'red', icon: '⭐' })],
    deleteSpaceId: 'space_test_1',
    tabsInGroup: [{ url: testUrl(1) }],
    expectedSpacesAfterDo: [],
    expectedTabsAfterDo: [],
  },

  // Case 4: Delete first space (index preservation)
  {
    name: 'Case 4: Delete first space',
    spaces: [
      makeSpace(1),
      makeSpace(2, { color: 'green' }),
      makeSpace(3, { color: 'red' }),
    ],
    deleteSpaceId: 'space_test_1',
    tabsInGroup: [],
    expectedSpacesAfterDo: [
      spaceToShape(makeSpace(2, { color: 'green' }), 0),
      spaceToShape(makeSpace(3, { color: 'red' }), 1),
    ],
    expectedTabsAfterDo: [],
  },

  // Case 5: Delete middle space (index preservation)
  {
    name: 'Case 5: Delete middle space',
    spaces: [
      makeSpace(1),
      makeSpace(2, { color: 'green' }),
      makeSpace(3, { color: 'red' }),
    ],
    deleteSpaceId: 'space_test_2',
    tabsInGroup: [],
    expectedSpacesAfterDo: [
      spaceToShape(makeSpace(1), 0),
      spaceToShape(makeSpace(3, { color: 'red' }), 1),
    ],
    expectedTabsAfterDo: [],
  },

  // Case 6: Delete last space (index preservation)
  {
    name: 'Case 6: Delete last space',
    spaces: [
      makeSpace(1),
      makeSpace(2, { color: 'green' }),
      makeSpace(3, { color: 'red' }),
    ],
    deleteSpaceId: 'space_test_3',
    tabsInGroup: [],
    expectedSpacesAfterDo: [
      spaceToShape(makeSpace(1), 0),
      spaceToShape(makeSpace(2, { color: 'green' }), 1),
    ],
    expectedTabsAfterDo: [],
  },

];

// --- Test Runner ---

/**
 * Runs one case: replace the space list with the test spaces, delete one,
 * undo. Throws on the first mismatch.
 *
 * The cases compare the whole space list, so they replace it with only the
 * test spaces. The tester's real spaces are saved first and put back in the
 * finally block, so a failed case can't leave them deleted.
 */
async function runDeleteSpaceCase(testCase: TestCase, windowId: number): Promise<void>
{
  console.log(`\n--- ${testCase.name} ---`);

  const savedSpaces = await spaceManagerProxy.getSpaces();
  const spaceIds = testCase.spaces.map(s => s.id);

  await withKeeperTab(windowId, async (keeperTabId) =>
  {
    try
    {
      // Setup: seed the test spaces through SpaceManager rather than writing
      // storage directly. DeleteSpaceAction's do()/undo() are per-operation
      // (removeSpace/addSpace), so they act on background's in-memory list,
      // which a direct storage write would leave holding something else.
      await spaceManagerProxy.replaceAll(testCase.spaces);
      await settle();

      // Create tabs in a Chrome group matching the target space name
      const targetSpace = testCase.spaces.find(s => s.id === testCase.deleteSpaceId);
      let groupId: number | undefined;

      if (targetSpace && testCase.tabsInGroup.length > 0)
      {
        for (const tabDef of testCase.tabsInGroup)
        {
          const tab = await chrome.tabs.create({
            url: tabDef.url,
            active: false,
            windowId,
          });
          if (tab.id)
          {
            if (groupId === undefined)
            {
              groupId = await chrome.tabs.group({
                tabIds: [tab.id],
                createProperties: { windowId },
              });
              await chrome.tabGroups.update(groupId, {
                title: targetSpace.name,
                color: toChromeColor(targetSpace.color),
              });
            }
            else
            {
              await chrome.tabs.group({ tabIds: [tab.id], groupId });
            }
          }
        }
        await settle();
      }

      // Verify setup
      const setupSpaces = await readSpacesFromStorage();
      const setupSpaceShapes = spacesToShapes(setupSpaces);
      const originalSpaceShapes = spacesToShapes(testCase.spaces);
      console.log(`  Spaces setup:\n${formatSpaceShapes(setupSpaceShapes)}`);

      const setupSpaceCheck = spaceShapesEqual(originalSpaceShapes, setupSpaceShapes);
      if (!setupSpaceCheck.equal) throw new Error(`Setup spaces: ${setupSpaceCheck.diff}`);

      const setupTabs = await getTestTabState(windowId, keeperTabId);
      console.log(`  Tabs setup:\n${formatTabShapes(setupTabs)}`);

      // Give every test space its preferences, checked after do() and undo()
      const otherSpaceIds = spaceIds.filter(id => id !== testCase.deleteSpaceId);
      await seedSpacePrefs(spaceIds);

      // Build original tab shapes for undo verification
      const originalTabShapes: TabShape[] = testCase.tabsInGroup.map(t => ({
        url: t.url,
        group: targetSpace?.name,
      }));

      // Create action
      const action = new DeleteSpaceAction(
        testCase.deleteSpaceId,
        () => [...testCase.spaces],
        windowId
      );

      // --- do() ---
      await action.do();
      await settle();

      const afterDoSpaces = await readSpacesFromStorage();
      const afterDoSpaceShapes = spacesToShapes(afterDoSpaces);
      console.log(`  Spaces after do():\n${formatSpaceShapes(afterDoSpaceShapes)}`);
      console.log(`  Description: "${action.description}"`);

      const doSpaceCheck = spaceShapesEqual(testCase.expectedSpacesAfterDo, afterDoSpaceShapes);
      if (!doSpaceCheck.equal) throw new Error(`Spaces after do(): ${doSpaceCheck.diff}`);

      const afterDoTabs = await getTestTabState(windowId, keeperTabId);
      console.log(`  Tabs after do():\n${formatTabShapes(afterDoTabs)}`);

      const doTabCheck = tabShapesEqual(testCase.expectedTabsAfterDo, afterDoTabs);
      if (!doTabCheck.equal) throw new Error(`Tabs after do(): ${doTabCheck.diff}`);

      // The deleted space's preferences are gone, the other spaces' are not
      const doPrefsProblem = await checkSpacePrefs(otherSpaceIds, [testCase.deleteSpaceId]);
      if (doPrefsProblem) throw new Error(`Preferences after do(): ${doPrefsProblem}`);

      // --- undo() ---
      await action.undo();
      await settle();

      const afterUndoSpaces = await readSpacesFromStorage();
      const afterUndoSpaceShapes = spacesToShapes(afterUndoSpaces);
      console.log(`  Spaces after undo():\n${formatSpaceShapes(afterUndoSpaceShapes)}`);

      const undoSpaceCheck = spaceShapesEqual(originalSpaceShapes, afterUndoSpaceShapes);
      if (!undoSpaceCheck.equal) throw new Error(`Spaces after undo(): ${undoSpaceCheck.diff}`);

      // Undo brings the deleted space's preferences back
      const undoPrefsProblem = await checkSpacePrefs(spaceIds, []);
      if (undoPrefsProblem) throw new Error(`Preferences after undo(): ${undoPrefsProblem}`);

      // Verify tabs restored in group
      if (testCase.tabsInGroup.length > 0)
      {
        const afterUndoTabs = await getTestTabState(windowId, keeperTabId);
        console.log(`  Tabs after undo():\n${formatTabShapes(afterUndoTabs)}`);

        const undoTabCheck = tabShapesEqual(originalTabShapes, afterUndoTabs);
        if (!undoTabCheck.equal) throw new Error(`Tabs after undo(): ${undoTabCheck.diff}`);
      }
    }
    finally
    {
      // Cleanup: close remaining test tabs
      const allTabs = await chrome.tabs.query({ windowId });
      const remainingTestTabIds = allTabs
        .filter(t => t.id !== keeperTabId && t.url?.startsWith(TEST_URL_PREFIX))
        .map(t => t.id!)
        .filter(id => id !== undefined);

      if (remainingTestTabIds.length > 0)
      {
        try { await chrome.tabs.remove(remainingTestTabIds); }
        catch { /* ignore */ }
      }

      // Cleanup: remove the seeded preferences, keeping the tester's own
      await clearSpacePrefs(spaceIds);

      // Cleanup: put the tester's own spaces back, through SpaceManager for
      // the same reason as the setup above
      await spaceManagerProxy.replaceAll(savedSpaces);
      await settle();
    }
  });
}

// Section Z: one runner case per test case
export const SECTION_Z_CASES: RunnerTestCase[] = TEST_CASES.map((testCase, i) =>
  unitTestCase(`Z.${i + 1}`, withoutCasePrefix(testCase.name), (windowId) => runDeleteSpaceCase(testCase, windowId)));
