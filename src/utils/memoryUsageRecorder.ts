// DEV-only memory usage history, for spotting leaks over days of use.
//
// Background and each open sidebar record one sample about once an hour, each
// measuring only what is its own:
// - background: chrome.storage use. Storage is shared by the whole extension,
//   so it is recorded once, here, not by every sidebar. Background has no heap
//   number - a service worker lacks performance.memory.
// - a sidebar: its page's JS heap size.
// A value that only ever grows points at a leak.
//
// Samples go to chrome.storage.local (on disk), one key per source, and
// nothing is kept in memory between samples: a recording reads the source's
// key, adds one sample, drops samples older than 7 days and writes it back.
// One key per source means background and the sidebars never overwrite each
// other's samples. The recorder's own keys are left out of the recorded
// storage size, so the history does not show up as a leak of its own.

/** One measurement of one source. */
export interface MemorySample
{
  time: number;
  // Sidebar samples: performance.memory (Chrome-only)
  heapUsed?: number;
  heapTotal?: number;
  // Background samples: chrome.storage use, the recorder's own keys excluded
  localBytes?: number;
  sessionBytes?: number;
}

/** Where samples come from: background, or the sidebar of one window. */
export type MemorySource = { kind: 'background' } | { kind: 'sidebar'; windowId: number };

/** All samples of one source, oldest first. */
export interface MemorySeries
{
  kind: MemorySource['kind'];
  key: string;
  label: string;
  samples: MemorySample[];
}

interface ChromePerformanceMemory
{
  usedJSHeapSize: number;
  totalJSHeapSize: number;
}

export class MemoryUsageRecorder
{
  static readonly KEY_PREFIX = 'devMemoryUsage_';
  static readonly INTERVAL_MS = 60 * 60 * 1000;
  static readonly MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

  /** The storage key of one source's samples. */
  static keyFor(source: MemorySource): string
  {
    return source.kind === 'background'
      ? `${MemoryUsageRecorder.KEY_PREFIX}background`
      : `${MemoryUsageRecorder.KEY_PREFIX}sidebar_${source.windowId}`;
  }

  /** Records a sample unless this source recorded one less than an hour ago. */
  static async recordIfDue(source: MemorySource): Promise<boolean>
  {
    const key = MemoryUsageRecorder.keyFor(source);
    const samples = await MemoryUsageRecorder.#read(key);
    const last = samples[samples.length - 1];
    if (last && Date.now() - last.time < MemoryUsageRecorder.INTERVAL_MS) return false;

    await MemoryUsageRecorder.#append(source, key, samples);
    return true;
  }

  /** Records a sample now, however recent the last one is. */
  static async recordNow(source: MemorySource): Promise<void>
  {
    const key = MemoryUsageRecorder.keyFor(source);
    await MemoryUsageRecorder.#append(source, key, await MemoryUsageRecorder.#read(key));
  }

  /** Every source's samples, background first, then the sidebars by window id. */
  static async readAll(): Promise<MemorySeries[]>
  {
    const all = await chrome.storage.local.get(null);
    const series: MemorySeries[] = [];

    // One series per recorder key
    for (const [key, value] of Object.entries(all))
    {
      if (!key.startsWith(MemoryUsageRecorder.KEY_PREFIX) || !Array.isArray(value)) continue;
      const name = key.slice(MemoryUsageRecorder.KEY_PREFIX.length);
      const label = name === 'background' ? 'Background' : `Sidebar, window ${name.replace(/^sidebar_/, '')}`;
      series.push({ kind: name === 'background' ? 'background' : 'sidebar', key, label, samples: value as MemorySample[] });
    }

    return series.sort((a, b) =>
      (a.label === 'Background' ? -1 : b.label === 'Background' ? 1 : a.label.localeCompare(b.label)));
  }

  /** Removes every recorded sample. */
  static async clear(): Promise<void>
  {
    await chrome.storage.local.remove(await MemoryUsageRecorder.#recorderKeys());
  }

  static async #read(key: string): Promise<MemorySample[]>
  {
    const value = (await chrome.storage.local.get(key))[key];
    return Array.isArray(value) ? value as MemorySample[] : [];
  }

  static async #append(source: MemorySource, key: string, samples: MemorySample[]): Promise<void>
  {
    const sample = source.kind === 'background'
      ? await MemoryUsageRecorder.#measureStorage()
      : MemoryUsageRecorder.#measureHeap();
    const cutoff = sample.time - MemoryUsageRecorder.MAX_AGE_MS;
    const kept = samples.filter(s => s.time >= cutoff);
    kept.push(sample);
    await chrome.storage.local.set({ [key]: kept });
    await MemoryUsageRecorder.#dropStaleSources(cutoff);
  }

  /**
   * Removes the keys of sources whose newest sample is older than the
   * history keeps - the sidebar of a window closed over a week ago - so
   * closed windows do not leave keys behind for good.
   */
  static async #dropStaleSources(cutoff: number): Promise<void>
  {
    const all = await chrome.storage.local.get(null);
    const stale: string[] = [];

    // A source is stale when it has no sample newer than the cutoff
    for (const [key, value] of Object.entries(all))
    {
      if (!key.startsWith(MemoryUsageRecorder.KEY_PREFIX) || !Array.isArray(value)) continue;
      const newest = (value as MemorySample[])[value.length - 1];
      if (!newest || newest.time < cutoff) stale.push(key);
    }

    if (stale.length > 0) await chrome.storage.local.remove(stale);
  }

  /** Background's sample: the extension's storage use. */
  static async #measureStorage(): Promise<MemorySample>
  {
    const recorderKeys = await MemoryUsageRecorder.#recorderKeys();
    const [localTotal, recorderBytes, sessionBytes] = await Promise.all([
      chrome.storage.local.getBytesInUse(null),
      recorderKeys.length > 0 ? chrome.storage.local.getBytesInUse(recorderKeys) : Promise.resolve(0),
      chrome.storage.session.getBytesInUse(null),
    ]);

    return { time: Date.now(), localBytes: localTotal - recorderBytes, sessionBytes };
  }

  /** A sidebar's sample: its page's JS heap. */
  static #measureHeap(): MemorySample
  {
    const memory = (performance as unknown as { memory?: ChromePerformanceMemory }).memory;
    return { time: Date.now(), heapUsed: memory?.usedJSHeapSize, heapTotal: memory?.totalJSHeapSize };
  }

  static async #recorderKeys(): Promise<string[]>
  {
    const all = await chrome.storage.local.get(null);
    return Object.keys(all).filter(key => key.startsWith(MemoryUsageRecorder.KEY_PREFIX));
  }
}
