// DEV-only "Memory Usage" dialog: shows the history MemoryUsageRecorder keeps
// (one series per source): storage use from background, JS heap from each
// window's sidebar, so a leak shows up as a line that keeps climbing. "Export JSON" saves the whole
// history to a file.

import { useCallback, useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { MemorySample, MemorySeries, MemoryUsageRecorder } from '../utils/memoryUsageRecorder';
import { recordBackgroundMemoryUsage } from '../tests/inpanel/backgroundHooks';

interface MemoryUsageDialogProps
{
  isOpen: boolean;
  onClose: () => void;
  // Records this sidebar's sample now (it needs the sidebar's window id)
  onRecordSidebarNow: () => Promise<void>;
}

const SPARKLINE_WIDTH = 220;
const SPARKLINE_HEIGHT = 28;

function formatBytes(bytes: number | undefined): string
{
  if (bytes === undefined) return 'n/a';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(time: number): string
{
  return new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** A small line chart of one measure over a series' samples. */
function Sparkline({ values }: { values: number[] })
{
  if (values.length < 2) return <span className="text-gray-400">not enough samples yet</span>;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((v, i) =>
  {
    const x = (i / (values.length - 1)) * SPARKLINE_WIDTH;
    const y = SPARKLINE_HEIGHT - ((v - min) / range) * SPARKLINE_HEIGHT;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  return (
    <svg width={SPARKLINE_WIDTH} height={SPARKLINE_HEIGHT} className="text-blue-500 overflow-visible">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} />
    </svg>
  );
}

/** One measure's row: name, first and latest value, and its sparkline. */
function MeasureRow({ name, samples, pick, format }: {
  name: string;
  samples: MemorySample[];
  pick: (s: MemorySample) => number | undefined;
  format: (v: number | undefined) => string;
})
{
  const values = samples.map(pick).filter((v): v is number => v !== undefined);
  return (
    <div className="py-1">
      <div className="flex justify-between gap-2">
        <span className="font-mono truncate">{name}</span>
        <span className="flex-shrink-0 text-gray-500 dark:text-gray-400">
          {format(values[0])} → {format(values[values.length - 1])}
        </span>
      </div>
      <Sparkline values={values} />
    </div>
  );
}

function SeriesSection({ series }: { series: MemorySeries })
{
  const { samples } = series;
  const latest = samples[samples.length - 1];
  // Storage is shared by the whole extension, so only background's section
  // shows it; each sidebar's section shows that sidebar's heap
  const isBackground = series.kind === 'background';

  return (
    <div className="border-t border-gray-200 dark:border-gray-700 pt-2">
      <div className="font-medium">{series.label}</div>
      <div className="text-gray-500 dark:text-gray-400">
        {samples.length} sample{samples.length === 1 ? '' : 's'}
        {latest && <>, latest {formatTime(latest.time)}</>}
      </div>
      {isBackground
        ? (
          <>
            <MeasureRow name="storage.local" samples={samples} pick={s => s.localBytes} format={formatBytes} />
            <MeasureRow name="storage.session" samples={samples} pick={s => s.sessionBytes} format={formatBytes} />
          </>
        )
        : <MeasureRow name="JS heap used" samples={samples} pick={s => s.heapUsed} format={formatBytes} />}
    </div>
  );
}

export function MemoryUsageDialog({ isOpen, onClose, onRecordSidebarNow }: MemoryUsageDialogProps)
{
  const [series, setSeries] = useState<MemorySeries[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () =>
  {
    setSeries(await MemoryUsageRecorder.readAll());
  }, []);

  useEffect(() =>
  {
    if (isOpen) void reload();
  }, [isOpen, reload]);

  // Runs one button's action, showing its error instead of losing it
  const run = async (action: () => Promise<void>) =>
  {
    setBusy(true);
    setError(null);
    try
    {
      await action();
      await reload();
    }
    catch (err)
    {
      setError(err instanceof Error ? err.message : String(err));
    }
    finally
    {
      setBusy(false);
    }
  };

  const handleRecordNow = () => run(async () =>
  {
    await onRecordSidebarNow();
    await recordBackgroundMemoryUsage();
  });

  const handleClear = () => run(() => MemoryUsageRecorder.clear());

  // Saves the whole history as a JSON file through a temporary download link
  const handleExport = () => run(async () =>
  {
    const all = await MemoryUsageRecorder.readAll();
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), series: all }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sidebar-memory-usage-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
  });

  const footer = (
    <div className="flex justify-end gap-2 p-3 border-t border-gray-200 dark:border-gray-700">
      <button onClick={handleRecordNow} disabled={busy} className="px-3 py-1 rounded bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50">
        Record Now
      </button>
      <button onClick={handleClear} disabled={busy} className="px-3 py-1 rounded bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50">
        Clear
      </button>
      <button onClick={handleExport} disabled={busy} className="px-3 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">
        Export JSON
      </button>
    </div>
  );

  return (
    <Dialog isOpen={isOpen} onClose={onClose} title="Memory Usage" maxWidth="max-w-sm" footer={footer}>
      <div className="p-3 space-y-2 text-gray-700 dark:text-gray-300">
        <p className="text-gray-500 dark:text-gray-400">
          One sample about every hour per source, kept for 7 days. Background records the extension's storage use (shared by all windows); each sidebar records its own JS heap. Each row shows the first and latest value; a line that keeps climbing is a leak to look into.
        </p>
        {error && (
          <div className="p-2 rounded bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-200">{error}</div>
        )}
        {series.length === 0
          ? <p>No samples yet. Click <b>"Record Now"</b> to take the first one.</p>
          : series.map(s => <SeriesSection key={s.key} series={s} />)}
      </div>
    </Dialog>
  );
}
