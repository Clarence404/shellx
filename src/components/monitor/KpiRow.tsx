import type { MonitorSnapshot } from "../../types/monitor";
import { Sparkline } from "./Sparkline";
import {
  fmtRate, healthOf, healthColor, healthFade, netRate, series,
} from "./format";
import { useT } from "../../i18n";

type SubTab = "performance" | "cpu" | "memory" | "network" | "process" | "disk";

interface KpiDef {
  key: string;
  label: string;
  value: string;
  unit?: string;
  sub: string;
  values: number[];
  color: string;
  badgePct?: number;   // drives the health chip when present
  /** Colours the sub-line when it is carrying a warning rather than a
   *  plain figure. */
  subTone?: "warn";
  jump: SubTab;
}

/**
 * The always-visible metric strip. Five tiles — CPU, memory, swap, network,
 * disk I/O — each with a mini trend, so the whole machine reads at a glance
 * without switching sub-tabs. Clicking a tile jumps to its detail view.
 */
export function KpiRow({
  snapshots, onJump,
}: {
  snapshots: MonitorSnapshot[];
  onJump: (t: SubTab) => void;
}) {
  const t = useT();
  const latest = snapshots[snapshots.length - 1];
  if (!latest) return null;

  const mem = latest.memory;
  const memPct = mem.totalKb ? (mem.usedKb / mem.totalKb) * 100 : 0;
  const swapping = latest.paging.swapInPerSec >= 1 || latest.paging.swapOutPerSec >= 1;
  const net = netRate(latest);
  const io = latest.diskIo;
  // Whole numbers: the tile has room for a glance, not a measurement.
  const gbShort = (mb: number) =>
    mb >= 1_048_576 ? `${(mb / 1_048_576).toFixed(1)}T` : `${Math.round(mb / 1024)}G`;

  const defs: KpiDef[] = [
    {
      key: "cpu", label: "CPU",
      value: (latest.cpu?.totalPct ?? 0).toFixed(1), unit: "%",
      sub: `${latest.cpu?.corePct.length ?? 0} ${t("cores")}`,
      values: series(snapshots, (s) => s.cpu?.totalPct ?? 0),
      color: "var(--accent)", badgePct: latest.cpu?.totalPct ?? 0, jump: "cpu",
    },
    {
      key: "mem", label: t("Memory"),
      value: memPct.toFixed(0), unit: "%",
      sub: swapping
        // Only while pages are actually moving: swap merely being
        // occupied is normal and says nothing.
        ? `swap ↑${Math.round(latest.paging.swapOutPerSec)} ${t("pg/s")}`
        : `${fmtKbShort(mem.availableKb)} ${t("available")}`,
      subTone: swapping ? "warn" : undefined,
      values: series(snapshots, (s) => s.memory.totalKb ? (s.memory.usedKb / s.memory.totalKb) * 100 : 0),
      color: "var(--success)", badgePct: memPct, jump: "memory",
    },
    {
      key: "net", label: t("Network"),
      value: fmtRateShort(net.rx + net.tx).v, unit: fmtRateShort(net.rx + net.tx).u,
      sub: `↓${fmtRateShort(net.rx).v}${fmtRateShort(net.rx).u} ↑${fmtRateShort(net.tx).v}${fmtRateShort(net.tx).u}`,
      values: series(snapshots, (s) => { const r = netRate(s); return r.rx + r.tx; }),
      color: "var(--accent)", jump: "network",
    },
    {
      key: "disk", label: t("Disk I/O"),
      value: fmtRateShort(io.readBytesPerSec + io.writeBytesPerSec).v,
      unit: fmtRateShort(io.readBytesPerSec + io.writeBytesPerSec).u,
      // Capacity rather than the read/write split: the tile's own
      // number is already the I/O rate, and "how full is this machine"
      // had no place on the overview at all.
      sub: latest.diskTotals.sizeMb > 0
        ? `${gbShort(latest.diskTotals.usedMb)}/${gbShort(latest.diskTotals.sizeMb)} ${t("used")}`
        : `R ${fmtRateShort(io.readBytesPerSec).v} · W ${fmtRateShort(io.writeBytesPerSec).v}`,
      values: series(snapshots, (s) => s.diskIo.readBytesPerSec + s.diskIo.writeBytesPerSec),
      color: "var(--warn)", jump: "disk",
    },
  ];

  return (
    <div style={{
      display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
      gap: 10, padding: "14px 16px 4px", flexShrink: 0,
    }}>
      {defs.map((d) => {
        const health = d.badgePct != null ? healthOf(d.badgePct) : null;
        return (
          <button
            key={d.key}
            onClick={() => onJump(d.jump)}
            title={fmtRate === fmtRate ? undefined : undefined}
            style={{
              position: "relative", overflow: "hidden", textAlign: "left",
              background: "var(--panel-1)", border: "1px solid var(--border)",
              borderRadius: 10, padding: "11px 12px 8px", cursor: "pointer",
            }}
          >
            <div style={{
              fontSize: 10, letterSpacing: 0.4, textTransform: "uppercase",
              color: "var(--text-3)", fontWeight: 600,
            }}>{d.label}</div>
            <div style={{
              fontSize: 22, fontWeight: 700, letterSpacing: -0.5,
              color: "var(--text-1)", fontVariantNumeric: "tabular-nums",
            }}>
              {d.value}<small style={{ fontSize: 12, fontWeight: 600, color: "var(--text-2)", marginLeft: 1 }}>{d.unit}</small>
            </div>
            <div style={{
              fontSize: 10, fontFamily: "var(--font-mono)",
              color: d.subTone === "warn" ? "var(--warn)" : "var(--text-3)",
              fontWeight: d.subTone === "warn" ? 700 : 400,
            }}>{d.sub}</div>
            {health && (
              <span style={{
                position: "absolute", top: 10, right: 10, fontSize: 9, fontWeight: 600,
                padding: "1px 6px", borderRadius: 999,
                background: healthFade[health], color: healthColor[health],
              }}>{health === "ok" ? t("Healthy") : health === "warn" ? t("Busy") : t("High")}</span>
            )}
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 24, opacity: 0.4 }}>
              <Sparkline data={d.values} color={d.color} height={24} width={120} fillContainer />
            </div>
          </button>
        );
      })}
    </div>
  );
}

function fmtKbShort(kb: number): string {
  const b = kb * 1024;
  if (b >= 1_073_741_824) return `${(b / 1_073_741_824).toFixed(1)}G`;
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(0)}M`;
  return `${(b / 1024).toFixed(0)}K`;
}
function fmtRateShort(bps: number): { v: string; u: string } {
  if (bps >= 1_048_576) return { v: (bps / 1_048_576).toFixed(1), u: "M/s" };
  if (bps >= 1024) return { v: (bps / 1024).toFixed(0), u: "K/s" };
  return { v: `${Math.round(bps)}`, u: "B/s" };
}
