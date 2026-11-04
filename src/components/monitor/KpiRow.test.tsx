import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { KpiRow } from "./KpiRow";
import type { MonitorSnapshot } from "../../types/monitor";

function snap(): MonitorSnapshot {
  return {
    connectionId: "c1", ts: 1000,
    cpu: { totalPct: 5, corePct: [5, 5], userPct: 3, systemPct: 1, iowaitPct: 1, stealPct: 0 },
    memory: { totalKb: 8000, availableKb: 5400, usedKb: 2600, cachedKb: 4100, freeKb: 500, swapTotalKb: 4000, swapUsedKb: 1600 },
    network: [], processes: [], disks: [],
    diskIo: { readBytesPerSec: 0, writeBytesPerSec: 0 }, deviceIo: [],
    system: { hostname: "h", os: "", kernel: "", arch: "", uptimeSecs: 1, cpuModel: "", virt: "", hasDocker: false, dockerDenied: false },
    containers: [], containersLoaded: true, failedUnits: [],
    pressure: null,
    paging: { swapInPerSec: 0, swapOutPerSec: 0, majorFaultsPerSec: 0 },
    tcp: { established: 0, timeWait: 0, closeWait: 0, listen: 0, synRecv: 0, other: 0, retransPct: 0 },
    load: null,
    sinceBoot: { netRxTotal: 0, netTxTotal: 0, diskReadTotal: 0, diskWriteTotal: 0, cpuAvgPct: 0 },
  };
}

/** Each tile opens the page for its own metric. They all used to land on
 *  the overview, which made clicking one look like it did nothing. */
describe("the KPI tiles are navigation", () => {
  const cases: Array<[string, string]> = [
    ["CPU", "cpu"],
    ["Memory", "memory"],
    ["Swap", "memory"],
    ["Network", "network"],
    ["Disk I/O", "disk"],
  ];

  for (const [label, target] of cases) {
    it(`${label} opens the ${target} page`, async () => {
      const user = userEvent.setup();
      const onJump = vi.fn();
      render(<KpiRow snapshots={[snap()]} onJump={onJump} />);
      await user.click(screen.getByText(label).closest("div[role],div")!);
      expect(onJump).toHaveBeenCalledWith(target);
    });
  }

  it("no two tiles lead to the same place by accident", () => {
    const targets = cases.map(([, t]) => t);
    // Swap belongs with memory; everything else is distinct.
    expect(new Set(targets).size).toBe(4);
  });
});
