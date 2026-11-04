import { create } from "zustand";
import type { MonitorSnapshot } from "../types/monitor";

/** How far back history is kept. The longest window the panel offers is
 *  an hour, so there is no reason to hold more. */
export const RETAIN_MS = 60 * 60_000;

/** Hard ceiling per connection, in case something polls far faster than
 *  the UI allows. An hour at the fastest offered rate (1s) is 3600. */
const MAX_SAMPLES = 4000;

/** Fields worth only their most recent value: the process list, the
 *  container list and the failed units are shown for "now" and never
 *  charted. An hour of 60-row process tables, each row carrying a full
 *  command line, would be tens of MB per host; the numbers that are
 *  actually plotted are a few hundred bytes a sample. */
function lighten(s: MonitorSnapshot): MonitorSnapshot {
  if (s.processes.length === 0 && s.containers.length === 0 && s.failedUnits.length === 0) return s;
  return { ...s, processes: [], containers: [], failedUnits: [] };
}

/** Drop samples older than the retention window, then enforce the cap. */
function prune(list: MonitorSnapshot[], now: number): MonitorSnapshot[] {
  const cutoff = now - RETAIN_MS;
  let from = 0;
  while (from < list.length && list[from].ts < cutoff) from++;
  const kept = from > 0 ? list.slice(from) : list;
  return kept.length > MAX_SAMPLES ? kept.slice(kept.length - MAX_SAMPLES) : kept;
}

interface MonitorState {
  snapshots: Record<string, MonitorSnapshot[]>;
  push: (snap: MonitorSnapshot) => void;
  clear: (connId: string) => void;
}

export const useMonitorStore = create<MonitorState>((set) => ({
  snapshots: {},
  push(snap) {
    set((s) => {
      const existing = s.snapshots[snap.connectionId] ?? [];
      // Only the last entry still carries its heavy lists — every older
      // one was lightened as it was displaced, so this stays O(1) work
      // on top of the copy the update needs anyway.
      const next = existing.length
        ? [...existing.slice(0, -1), lighten(existing[existing.length - 1]), snap]
        : [snap];
      return {
        snapshots: { ...s.snapshots, [snap.connectionId]: prune(next, snap.ts) },
      };
    });
  },
  clear(connId) {
    set((s) => {
      if (!(connId in s.snapshots)) return s;
      const { [connId]: _dropped, ...rest } = s.snapshots;
      return { snapshots: rest };
    });
  },
}));

/** The samples inside a time window, ending at the newest one.
 *  Windowing by timestamp rather than by count because the poll rate
 *  changes: a panel samples every 2s, a backgrounded host every 10s, so
 *  "the last 60 samples" is not a fixed span of time. */
export function withinWindow(list: MonitorSnapshot[], windowSecs: number): MonitorSnapshot[] {
  if (list.length === 0) return list;
  const newest = list[list.length - 1].ts;
  const cutoff = newest - windowSecs * 1000;
  let from = 0;
  while (from < list.length && list[from].ts < cutoff) from++;
  // Always leave two points: one sample draws no line.
  return list.slice(Math.min(from, Math.max(0, list.length - 2)));
}
