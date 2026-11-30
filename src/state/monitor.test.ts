import { describe, it, expect, beforeEach } from "vitest";
import { useMonitorStore, withinWindow, RETAIN_MS } from "./monitor";
import type { MonitorSnapshot, ProcessRow } from "../types/monitor";

const proc = (pid: number): ProcessRow => ({
  pid, cpuPct: 1, memPct: 1, name: "java", state: "S",
  rssKb: 1000, elapsedSecs: 10, cmdline: "/usr/bin/java -jar /opt/app/api.jar",
});

function snap(ts: number, over: Partial<MonitorSnapshot> = {}): MonitorSnapshot {
  return {
    connectionId: "c1", ts,
    cpu: { totalPct: 5, corePct: [5], userPct: 3, systemPct: 1, iowaitPct: 1, stealPct: 0 },
    memory: { totalKb: 1000, availableKb: 700, usedKb: 300, cachedKb: 200, freeKb: 500, swapTotalKb: 0, swapUsedKb: 0 },
    network: [], processes: [proc(1), proc(2)], disks: [],
    diskTotals: { sizeMb: 0, usedMb: 0, availMb: 0, usePct: 0 },
    diskIo: { readBytesPerSec: 0, writeBytesPerSec: 0 }, deviceIo: [],
    system: { hostname: "h", os: "", kernel: "", arch: "", uptimeSecs: 1, cpuModel: "", virt: "", hasDocker: false, dockerDenied: false },
    containers: [], containersLoaded: true, failedUnits: [],
    pressure: null,
    paging: { swapInPerSec: 0, swapOutPerSec: 0, majorFaultsPerSec: 0 },
    tcp: { established: 0, timeWait: 0, closeWait: 0, listen: 0, synRecv: 0, other: 0, retransPct: 0 },
    load: null,
    sinceBoot: { netRxTotal: 0, netTxTotal: 0, diskReadTotal: 0, diskWriteTotal: 0, cpuAvgPct: 0 },
    ...over,
  };
}

const listOf = (connId = "c1") => useMonitorStore.getState().snapshots[connId] ?? [];

beforeEach(() => useMonitorStore.setState({ snapshots: {} }));

describe("history retention", () => {
  it("keeps samples in arrival order", () => {
    for (const ts of [1000, 2000, 3000]) useMonitorStore.getState().push(snap(ts));
    expect(listOf().map((s) => s.ts)).toEqual([1000, 2000, 3000]);
  });

  it("holds far more than the two minutes it used to", () => {
    // 10 minutes at 2s: the old 60-sample cap would have kept 2 minutes.
    for (let i = 0; i < 300; i++) useMonitorStore.getState().push(snap(i * 2000));
    expect(listOf()).toHaveLength(300);
  });

  it("drops samples once they age past the retention window", () => {
    useMonitorStore.getState().push(snap(0));
    useMonitorStore.getState().push(snap(1000));
    useMonitorStore.getState().push(snap(RETAIN_MS + 2000));
    // The first two are now older than an hour relative to the newest.
    expect(listOf().map((s) => s.ts)).toEqual([RETAIN_MS + 2000]);
  });

  it("only the newest sample carries the process list", () => {
    useMonitorStore.getState().push(snap(1000));
    useMonitorStore.getState().push(snap(2000));
    useMonitorStore.getState().push(snap(3000));
    const list = listOf();
    expect(list[0].processes).toEqual([]);
    expect(list[1].processes).toEqual([]);
    expect(list[2].processes).toHaveLength(2);
  });

  it("lightening leaves the charted numbers untouched", () => {
    useMonitorStore.getState().push(snap(1000, { cpu: { totalPct: 42, corePct: [42], userPct: 40, systemPct: 2, iowaitPct: 0, stealPct: 0 } }));
    useMonitorStore.getState().push(snap(2000));
    expect(listOf()[0].cpu?.totalPct).toBe(42);
    expect(listOf()[0].memory.availableKb).toBe(700);
  });

  it("keeps each connection's history apart", () => {
    useMonitorStore.getState().push(snap(1000));
    useMonitorStore.getState().push(snap(1000, { connectionId: "c2" }));
    expect(listOf("c1")).toHaveLength(1);
    expect(listOf("c2")).toHaveLength(1);
  });

  it("clear forgets one connection and leaves the rest", () => {
    useMonitorStore.getState().push(snap(1000));
    useMonitorStore.getState().push(snap(1000, { connectionId: "c2" }));
    useMonitorStore.getState().clear("c1");
    expect(Object.keys(useMonitorStore.getState().snapshots)).toEqual(["c2"]);
  });
});

describe("withinWindow", () => {
  const list = [0, 2000, 4000, 6000, 8000, 10000].map((ts) => snap(ts));

  it("returns the samples inside the span, counted back from the newest", () => {
    expect(withinWindow(list, 4).map((s) => s.ts)).toEqual([6000, 8000, 10000]);
  });

  it("returns everything when the window is longer than the history", () => {
    expect(withinWindow(list, 3600)).toHaveLength(6);
  });

  it("never returns a single point, which would draw no line", () => {
    expect(withinWindow(list, 0).length).toBeGreaterThanOrEqual(2);
  });

  it("copes with an empty history", () => {
    expect(withinWindow([], 60)).toEqual([]);
  });

  it("windows by time, so a slower poll rate still spans the same period", () => {
    // Backgrounded sampling: 10s apart rather than 2s.
    const slow = [0, 10000, 20000, 30000].map((ts) => snap(ts));
    expect(withinWindow(slow, 15).map((s) => s.ts)).toEqual([20000, 30000]);
  });
});
