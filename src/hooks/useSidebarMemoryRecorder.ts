// DEV-only: records this sidebar's memory usage sample about once an hour
// (see utils/memoryUsageRecorder.ts). The sidebar lives as long as its panel
// is open, so a plain timer is enough here. Background cannot keep a timer,
// so the same timer also wakes it to record the extension's storage use;
// with several sidebars open, the first to ask records and the rest find it
// is not due yet.

import { useCallback, useEffect } from 'react';
import { MemoryUsageRecorder, MemorySource } from '../utils/memoryUsageRecorder';
import { recordBackgroundMemoryUsage } from '../tests/inpanel/backgroundHooks';

// How often the timer checks whether a sample is due. Shorter than the
// sample interval, so a sample is not late by a whole hour after the panel
// opens just before one was due.
const CHECK_INTERVAL_MS = 10 * 60 * 1000;

async function sidebarSource(): Promise<MemorySource>
{
  const win = await chrome.windows.getCurrent();
  return { kind: 'sidebar', windowId: win.id ?? -1 };
}

/** Starts the hourly recording and returns a function that records a sample now. */
export function useSidebarMemoryRecorder(): () => Promise<void>
{
  useEffect(() =>
  {
    if (!import.meta.env.DEV) return;

    const check = () =>
    {
      void (async () =>
      {
        await MemoryUsageRecorder.recordIfDue(await sidebarSource());
        await recordBackgroundMemoryUsage(true);
      })().catch((error) => console.error('[MemoryUsage] sidebar recording failed:', error));
    };

    check();
    const timer = setInterval(check, CHECK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  return useCallback(async () =>
  {
    await MemoryUsageRecorder.recordNow(await sidebarSource());
  }, []);
}
