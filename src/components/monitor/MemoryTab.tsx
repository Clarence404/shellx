import { MemoryStick } from "lucide-react";
import type { MonitorSnapshot } from "../../types/monitor";
import { MetricChart } from "./MetricChart";
import { fmtKb, series } from "./format";
import { useT } from "../../i18n";
import { PressureBar } from "./PressureBar";

const card: React.CSSProperties = {
  background: "var(--panel-1)", border: "1px solid var(--border)",
  borderRadius: 12, padding: "14px 16px",
};
const sect: React.CSSProperties = {
  fontSize: 10, letterSpacing: 0.4, textTransform: "uppercase",
  color: "var(--text-3)", fontWeight: 700, margin: "2px 2px 8px",
};

/**
 * Memory in depth. The headline is availability rather than "free":
 * a healthy host runs with almost no free memory because the kernel
 * keeps a warm page cache, and that cache is handed back on demand.
 */
export function MemoryTab({ snapshots, intervalSecs }: {
  snapshots: MonitorSnapshot[];
  intervalSecs: number;
}) {
  const t = useT();
  const latest = snapshots[snapshots.length - 1];
  if (!latest) return null;
  const m = latest.memory;
  const stamps = snapshots.map((s) => s.ts);
  const pct = (kb: number) => (m.totalKb ? (kb / m.totalKb) * 100 : 0);
  const swapPct = m.swapTotalKb ? (m.swapUsedKb / m.swapTotalKb) * 100 : 0;
  const pg = latest.paging;
  const moving = pg.swapInPerSec >= 1 || pg.swapOutPerSec >= 1;

  return (
    <div style={{ padding: "12px 16px 16px" }}>
      <div style={sect}>{t("Availability")}</div>
      <div style={{ ...card, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
          <MemoryStick size={14} style={{ color: "var(--text-2)" }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Memory")}</span>
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-2)" }}>
            <b style={{ fontSize: 17, color: "var(--text-1)" }}>{fmtKb(m.availableKb)}</b>{" "}
            {t("available")} / {fmtKb(m.totalKb)}
          </span>
        </div>
        <MetricChart
          height={120}
          intervalSecs={intervalSecs}
          timestamps={stamps}
          max={100}
          format={(v) => `${v.toFixed(0)} %`}
          series={[
            {
              values: series(snapshots, (s) => (s.memory.totalKb ? (s.memory.usedKb / s.memory.totalKb) * 100 : 0)),
              color: "var(--accent)", fill: "color-mix(in srgb, var(--accent) 14%, transparent)",
              label: t("Used"),
            },
            {
              values: series(snapshots, (s) => (s.memory.totalKb ? (s.memory.availableKb / s.memory.totalKb) * 100 : 0)),
              color: "var(--success)", label: t("Available"),
            },
          ]}
        />
        <div style={{
          height: 12, borderRadius: 6, overflow: "hidden", display: "flex",
          marginTop: 12, background: "var(--panel-2)",
        }}>
          <div style={{ width: `${pct(m.usedKb)}%`, background: "var(--accent)" }} />
          <div style={{ width: `${pct(m.cachedKb)}%`, background: "color-mix(in srgb, var(--accent) 40%, var(--panel-2))" }} />
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 10, fontSize: 11.5 }}>
          <tbody>
            <Row k={t("Total")} v={fmtKb(m.totalKb)} />
            <Row k={t("Available")} v={fmtKb(m.availableKb)} strong
              hint={t("Free plus the reclaimable part of cache — the real headroom")} />
            <Row k={t("Used")} v={fmtKb(m.usedKb)} />
            <Row k={t("Cache")} v={fmtKb(m.cachedKb)}
              hint={t("Handed back to applications on demand, so it is not pressure")} />
            <Row k={t("Free")} v={fmtKb(m.freeKb)}
              hint={t("Untouched memory. Low is normal and not a problem on its own")} />
          </tbody>
        </table>
      </div>

      {latest.pressure && (
        <>
          <div style={sect}>{t("Memory pressure")}</div>
          <div style={{ ...card, marginBottom: 12 }}>
            <PressureBar
              label={t("Stalled on memory")}
              some={latest.pressure.memory.someAvg10}
              some60={latest.pressure.memory.someAvg60}
              full={latest.pressure.memory.fullAvg10}
            />
            <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 2, lineHeight: 1.5 }}>
              {t("Time lost to reclaiming or waiting for memory. Above zero means the kernel is working to free pages, whatever the usage percentage says.")}
            </div>
          </div>
        </>
      )}

      <div style={sect}>Swap</div>
      <div style={card}>
        {m.swapTotalKb === 0 ? (
          <div style={{ padding: "14px 4px", textAlign: "center", color: "var(--text-3)", fontSize: 11.5 }}>
            {t("No swap configured.")}
          </div>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "baseline", fontSize: 11, color: "var(--text-2)" }}>
              <span style={{ fontWeight: 600, color: "var(--text-1)" }}>{t("In use")}</span>
              <span style={{ marginLeft: "auto" }}>
                <b style={{ color: "var(--text-1)" }}>{fmtKb(m.swapUsedKb)}</b> / {fmtKb(m.swapTotalKb)}
              </span>
            </div>
            <div style={{
              height: 10, borderRadius: 5, overflow: "hidden",
              background: "var(--panel-2)", marginTop: 6,
            }}>
              <div style={{ width: `${swapPct}%`, height: "100%", background: "var(--warn)" }} />
            </div>

            {/* Occupancy is a stock, paging is a flow. A box can sit at
                80% swap for weeks without trouble; one moving pages every
                second is thrashing, and only the rate separates them. */}
            <div style={{ display: "flex", gap: 18, marginTop: 14 }}>
              <Stat k={t("Swap in")} v={`${Math.round(pg.swapInPerSec)}`} unit={t("pg/s")}
                colour={pg.swapInPerSec >= 100 ? "var(--warn)" : "var(--text-1)"} />
              <Stat k={t("Swap out")} v={`${Math.round(pg.swapOutPerSec)}`} unit={t("pg/s")}
                colour={pg.swapOutPerSec >= 100 ? "var(--error)" : "var(--text-1)"} />
              <Stat k={t("Major faults")} v={`${Math.round(pg.majorFaultsPerSec)}`} unit="/s"
                colour={pg.majorFaultsPerSec >= 100 ? "var(--warn)" : "var(--text-1)"} />
            </div>
            <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 8, lineHeight: 1.5 }}>
              {moving
                ? t("Pages are moving to or from disk right now — this host is short of memory.")
                : t("Swap is occupied but idle. Pages that were parked long ago cost nothing to leave there.")}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Row({ k, v, strong, hint }: { k: string; v: string; strong?: boolean; hint?: string }) {
  return (
    <tr title={hint}>
      <td style={{
        padding: "4px 0", color: strong ? "var(--text-1)" : "var(--text-2)",
        fontWeight: strong ? 600 : 400,
        borderBottom: "1px solid var(--panel-2)",
      }}>{k}</td>
      <td style={{
        padding: "4px 0", textAlign: "right", fontFamily: "var(--font-mono)",
        fontWeight: strong ? 700 : 400, color: "var(--text-1)",
        borderBottom: "1px solid var(--panel-2)",
      }}>{v}</td>
    </tr>
  );
}

function Stat({ k, v, unit, colour }: { k: string; v: string; unit: string; colour: string }) {
  return (
    <div>
      <div style={{ fontSize: 10, color: "var(--text-3)" }}>{k}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color: colour, fontFamily: "var(--font-mono)" }}>
        {v}<span style={{ fontSize: 10, color: "var(--text-3)", fontWeight: 400 }}> {unit}</span>
      </div>
    </div>
  );
}
