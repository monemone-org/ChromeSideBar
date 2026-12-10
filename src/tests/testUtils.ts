// Shared helpers for the unit tests in this folder. They used to run from
// their own DEV menu items; each now exports one Test Runner section, with one
// runner case per test (sections V to Z, see cases/index.ts in inpanel/).

import { TestCase } from './inpanel/types';
import { assertStep } from './inpanel/actions';

/**
 * Wraps one unit test as a runner case with a single assert step. `run`
 * throws to fail the case; it gets the runner's window, which the tests open
 * their tabs in.
 */
export function unitTestCase(id: string, title: string, run: (windowId: number) => Promise<void> | void): TestCase
{
  return {
    id,
    title,
    steps: [assertStep(title, async (ctx) => { await run(ctx.windowId); })],
  };
}

/** The old case names start with "Case N: ", which the runner's case id already says. */
export function withoutCasePrefix(name: string): string
{
  return name.replace(/^Case \d+:\s*/, '');
}

/**
 * Runs `work` with a spare blank tab open in the window, so closing every
 * test tab can never close the window itself. The tab is closed afterwards.
 */
export async function withKeeperTab<T>(windowId: number, work: (keeperTabId: number) => Promise<T>): Promise<T>
{
  const keeper = await chrome.tabs.create({ url: 'about:blank', active: false, windowId });
  try
  {
    return await work(keeper.id!);
  }
  finally
  {
    try { await chrome.tabs.remove(keeper.id!); }
    catch { /* already closed */ }
  }
}
