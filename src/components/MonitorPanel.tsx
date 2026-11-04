import { useEffect, useMemo, useState, useRef } from "react";
import { ShieldAlert, Server } from "lucide-react";
import { useMonitorStore, withinWindow } from "../state/monitor";
import { onMonitorUnsupported } from "../ipc/monitor";
import { claimMonitor, releaseMonitor } from "../state/monitorBridge";
import { useAlerts, alertsFor } from "../state/alerts";
import { useSessions } from "../state/sessions";
import { ActivitySwitcher } from "./paneChrome";
import { KpiRow } from "./monitor/KpiRow";
import { LoadBand } from "./monitor/LoadBand";
import { PerformanceTab } from "./monitor/PerformanceTab";
import { CpuTab } from "./monitor/CpuTab";
import { MemoryTab } from "./monitor/MemoryTab";
import { NetworkTab } from "./monitor/NetworkTab";
import { ProcessTab } from "./monitor/ProcessTab";
import { DiskTab } from "./monitor/DiskTab";
import { ContainerTab } from "./monitor/ContainerTab";
import { AlertsTab } from "./monitor/AlertsTab";
import { fmtKb, fmtUptime } from "./monitor/format";
import { useWidthTier, type WidthTier } from "./monitor/useWidth";
import { TriangleAlert } from "lucide-react";
import { useT } from "../i18n";

type SubTab = "performance" | "cpu" | "memory" | "network" | "process" | "disk" | "container" | "alerts";

const INTERVALS = [1, 2, 5, 10, 30] as const;
type IntervalSecs = typeof INTERVALS[number];

/** How far back the charts look. History is kept for an hour regardless;
 *  this only chooses how much of it is drawn, so switching is instant and
 *  costs no extra polling. */
const WINDOWS = [
  { secs: 60, label: "1m" },
  { secs: 300, label: "5m" },
  { secs: 900, label: "15m" },
  { secs: 3600, label: "1h" },
] as const;


function HostStrip({ title, system, memory, tier, switcher }: {
  /** The connection's saved name (label), shown as the strip's title —
   *  falls back to the reported hostname. */
  title?: string;
  system?: { hostname: string; os: string; kernel: string; arch: string; uptimeSecs: number; cpuModel: string; virt: string };
  memory?: { totalKb: number };
  tier: WidthTier;
  switcher: React.ReactNode;
}) {
  const t = useT();
  const [infoOpen, setInfoOpen] = useState(false);
  // Name, OS chip, switcher and uptime stay; the static specs (and the RAM
  // total, which the KPI tile already shows live) live behind the ⓘ.
  // Short OS name for the chip: drop the "LTS" suffix, keep the rest.
  const shortOs = system?.os.replace(/\s+LTS$/i, "") || "";
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 12, padding: "12px 16px",
      background: "var(--panel-1)", borderBottom: "1px solid var(--border)", flexShrink: 0,
      position: "relative",
    }}>
      <div style={{
        width: 34, height: 34, borderRadius: 8, background: "var(--accent-fade)",
        color: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
      }}><Server size={18} /></div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)" }}>{title || system?.hostname || "—"}</div>
        {system && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
            {shortOs && (
              <span style={{ fontSize: 10, color: "var(--text-2)", background: "var(--panel-2)", borderRadius: 4, padding: "1px 6px", whiteSpace: "nowrap" }}>{shortOs}</span>
            )}
            <button
              onClick={() => setInfoOpen((o) => !o)}
              aria-label={t("System info")}
              title={t("System info")}
              style={{
                width: 18, height: 18, borderRadius: "50%", border: "1px solid var(--border)",
                color: infoOpen ? "var(--accent)" : "var(--text-3)",
                background: infoOpen ? "var(--accent-fade)" : "transparent",
                borderColor: infoOpen ? "var(--accent)" : "var(--border)",
                display: "inline-flex", alignItems: "center", justifyContent: "center",
                fontSize: 11, fontWeight: 700, cursor: "pointer", fontStyle: "italic",
              }}
            >i</button>
          </div>
        )}
      </div>

      {infoOpen && system && (
        <>
          <div onClick={() => setInfoOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
          <div style={{
            position: "absolute", top: 54, left: 52, zIndex: 41, minWidth: 280,
            background: "var(--panel-1)", border: "1px solid var(--border)", borderRadius: 8,
            boxShadow: "0 10px 30px rgba(0,0,0,0.22)", padding: 8,
          }}>
            <div style={{ fontSize: 10, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, padding: "2px 6px 6px" }}>
              {t("System info")}
            </div>
            <InfoRow k={t("System")} v={system.os} />
            <InfoRow k={t("Kernel")} v={system.kernel} />
            <InfoRow k={t("Architecture")} v={system.arch} />
            {system.virt && <InfoRow k={t("Virtualization")} v={system.virt} />}
            {system.cpuModel && <InfoRow k="CPU" v={system.cpuModel} />}
            {memory && <InfoRow k={t("Memory")} v={fmtKb(memory.totalKb)} />}
            <InfoRow k={t("Hostname")} v={system.hostname} />
          </div>
        </>
      )}

      <div style={{ display: "flex", gap: 12, marginLeft: "auto", alignItems: "center", flexShrink: 0 }}>
        {system && (
          <span style={{
            fontSize: 11, color: "var(--success)", background: "var(--success-fade)",
            padding: "3px 9px", borderRadius: 999, fontWeight: 500, whiteSpace: "nowrap",
          }}>● {t("up")} {fmtUptime(system.uptimeSecs)}</span>
        )}
        {switcher}
      </div>
    </div>
  );
}
function InfoRow({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 16, padding: "4px 6px", fontSize: 11 }}>
      <span style={{ color: "var(--text-3)" }}>{k}</span>
      <span style={{ color: "var(--text-1)", fontFamily: "var(--font-mono)", textAlign: "right" }}>{v}</span>
    </div>
  );
}
function MonitorWaiting({ unsupported, intervalSecs }: { unsupported: boolean; intervalSecs: number }) {
  const t = useT();
  return (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      gap: 10, textAlign: "center", padding: "56px 24px", color: "var(--text-2)",
    }}>
      {unsupported ? (
        <>
          <ShieldAlert size={26} strokeWidth={1.5} style={{ color: "var(--warn)" }} />
          <div style={{ fontSize: "var(--font-ui-size)", color: "var(--text-1)" }}>
            {t("Monitoring is not supported on this host (Linux only)")}
          </div>
          <div style={{ fontSize: "calc(var(--font-ui-size) - 2px)", color: "var(--text-3)" }}>
            {t("Terminal, files and tunnels still work here.")}
          </div>
        </>
      ) : (
        <>
          <span style={{ display: "inline-flex", gap: 4, fontSize: 20, lineHeight: 1, color: "var(--accent)", letterSpacing: 1 }}>
            <span style={{ animation: "shellx-dot-pulse 1.4s ease-in-out infinite" }}>·</span>
            <span style={{ animation: "shellx-dot-pulse 1.4s ease-in-out 0.2s infinite" }}>·</span>
            <span style={{ animation: "shellx-dot-pulse 1.4s ease-in-out 0.4s infinite" }}>·</span>
          </span>
          <div style={{ fontSize: "var(--font-ui-size)", color: "var(--text-1)" }}>{t("Collecting data…")}</div>
          <div style={{ fontSize: "calc(var(--font-ui-size) - 2px)", color: "var(--text-3)" }}>
            {t("First sample due in")} {intervalSecs}s
          </div>
        </>
      )}
    </div>
  );
}

const EMPTY: never[] = [];

export function MonitorPanel({ connectionId }: { connectionId: string }) {
  const t = useT();
  const [subTab, setSubTab] = useState<SubTab>("performance");
  const [unsupported, setUnsupported] = useState(false);
  const [intervalSecs, setIntervalSecs] = useState<IntervalSecs>(2);
  const [windowSecs, setWindowSecs] = useState<number>(300);
  const all = useMonitorStore((s) => s.snapshots[connectionId]) ?? EMPTY;
  // Charts read the window; "latest" is the same sample either way.
  const snapshots = useMemo(() => withinWindow(all, windowSecs), [all, windowSecs]);
  const latest = snapshots[snapshots.length - 1];
  // The connection's saved name is the title the user recognizes — prefer
  // it over the remote's own hostname.
  const sessionLabel = useSessions((s) => s.sessions.find((x) => x.id === connectionId)?.label);
  const byConn = useAlerts((s) => s.byConn);
  const alerts = alertsFor(byConn, connectionId);
  // The tab's count: threshold alerts still firing, plus each failed
  // unit (those are listed by the units section, not twice).
  const firingCount = alerts.filter((a) => a.kind !== "failedUnit" && a.clearedAt === null).length;
  const unitCount = latest?.failedUnits.length ?? 0;
  const alertCount = firingCount + unitCount;

  const unlistenUnsupRef = useRef<(() => void) | undefined>(undefined);

  // Snapshots arrive through the app-wide bridge (it keeps sampling for
  // alerts after this panel closes), so the panel only claims a faster
  // rate while it is on screen.
  useEffect(() => {
    claimMonitor(connectionId, intervalSecs);
    return () => releaseMonitor(connectionId);
  }, [connectionId, intervalSecs]);

  useEffect(() => {
    let cancelled = false;
    onMonitorUnsupported(connectionId, () => setUnsupported(true))
      .then((u) => { if (cancelled) { u(); return; } unlistenUnsupRef.current = u; }).catch(() => {});
    return () => {
      cancelled = true;
      unlistenUnsupRef.current?.();
      unlistenUnsupRef.current = undefined;
    };
  }, [connectionId]);

  const waiting = unsupported || snapshots.length === 0;
  const [widthRef, tier] = useWidthTier<HTMLDivElement>();

  // A conditional sub-tab (containers, alerts) can disappear — fall back to
  // Performance so the pane never shows an orphaned empty view.
  useEffect(() => {
    if (subTab === "alerts" && alerts.length === 0 && (latest?.failedUnits.length ?? 0) === 0) setSubTab("performance");
    if (subTab === "container" && !latest?.system.hasDocker) setSubTab("performance");
  }, [subTab, latest, alerts.length]);

  return (
    // The whole panel is a fixed-height flex column: identity, controls,
    // load and KPIs stay pinned; only the content region below scrolls.
    // Width is measured here (not the window) — the drawer changes it.
    <div ref={widthRef} style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--panel-2)", minHeight: 0 }}>
      {/* Host strip always renders — it holds the view switcher, so leaving
          the monitor is reachable even while the first sample loads. */}
      <HostStrip
        title={sessionLabel}
        system={latest?.system}
        memory={latest?.memory}
        tier={tier}
        switcher={<ActivitySwitcher sessionId={connectionId} />}
      />

      {!waiting && (
        <div style={{
          padding: "9px 16px", display: "flex", alignItems: "center", gap: 6,
          background: "var(--panel-1)", borderBottom: "1px solid var(--border)",
          flexShrink: 0, flexWrap: "wrap",
        }}>
          {([
            ["performance", t("Overview")],
            ["cpu", "CPU"],
            ["memory", t("Memory")],
            ["disk", t("Disk")],
            ["network", t("Network")],
            ["process", t("Process")],
          ] as [SubTab, string][]).map(([id, label]) => (
            <button key={id} onClick={() => setSubTab(id)} style={{
              padding: "5px 12px", borderRadius: 6, fontSize: 12, cursor: "pointer", border: "none",
              background: subTab === id ? "var(--accent)" : "transparent",
              color: subTab === id ? "var(--text-on-accent)" : "var(--text-2)",
              fontWeight: subTab === id ? 600 : 400,
            }}>{label}</button>
          ))}
          {latest?.system.hasDocker && (
            <button onClick={() => setSubTab("container")} style={{
              padding: "5px 12px", borderRadius: 6, fontSize: 12, cursor: "pointer", border: "none",
              background: subTab === "container" ? "var(--accent)" : "transparent",
              color: subTab === "container" ? "var(--text-on-accent)" : "var(--text-2)",
              fontWeight: subTab === "container" ? 600 : 400,
            }}>
              {t("Containers")}
            </button>
          )}
          {(alerts.length > 0 || unitCount > 0) && (
            <button onClick={() => setSubTab("alerts")} style={{
              padding: "5px 10px", borderRadius: 6, fontSize: 12, cursor: "pointer",
              display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600,
              background: subTab === "alerts" ? "var(--error)" : "var(--error-fade)",
              color: subTab === "alerts" ? "#fff" : "var(--error)",
              border: `1px solid var(--error)`,
            }}>
              <TriangleAlert size={12} /> {t("Alerts")} {alertCount > 0 ? alertCount : ""}
            </button>
          )}
          <div style={{ flex: 1 }} />
          <span style={{ fontSize: 11, color: "var(--text-3)" }}>{t("Window")}</span>
          <select
            value={windowSecs}
            aria-label={t("Chart window")}
            onChange={(e) => setWindowSecs(Number(e.target.value))}
            style={{
              fontSize: 11, background: "var(--panel-2)", color: "var(--text-2)",
              border: "1px solid var(--border)", borderRadius: 6, padding: "3px 6px", cursor: "pointer",
            }}
          >
            {WINDOWS.map((w) => <option key={w.secs} value={w.secs}>{w.label}</option>)}
          </select>
          <span style={{ fontSize: 11, color: "var(--text-3)" }}>{t("Refresh")}</span>
          <select value={intervalSecs} onChange={(e) => setIntervalSecs(Number(e.target.value) as IntervalSecs)} style={{
            fontSize: 11, background: "var(--panel-2)", color: "var(--text-2)",
            border: "1px solid var(--border)", borderRadius: 6, padding: "3px 6px", cursor: "pointer",
          }}>
            {INTERVALS.map((s) => <option key={s} value={s}>{s}s</option>)}
          </select>
        </div>
      )}

      {!waiting && latest && <LoadBand latest={latest} showSinceBoot={tier === "wide"} />}

      {/* Scroll region: the KPI strip scrolls together with the content
          below it — everything under the load band moves as one. */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {waiting && <MonitorWaiting unsupported={unsupported} intervalSecs={intervalSecs} />}
        {!waiting && subTab === "performance" && <KpiRow snapshots={snapshots} onJump={setSubTab} />}
        {!waiting && subTab === "performance" && <PerformanceTab snapshots={snapshots} intervalSecs={intervalSecs} />}
        {!waiting && subTab === "cpu" && <CpuTab snapshots={snapshots} intervalSecs={intervalSecs} />}
        {!waiting && subTab === "memory" && <MemoryTab snapshots={snapshots} intervalSecs={intervalSecs} />}
        {!waiting && subTab === "network" && <NetworkTab snapshots={snapshots} intervalSecs={intervalSecs} />}
        {!waiting && subTab === "process" && <ProcessTab processes={latest?.processes ?? []} />}
        {!waiting && subTab === "disk" && <DiskTab snapshots={snapshots} intervalSecs={intervalSecs} />}
        {!waiting && subTab === "container" && <ContainerTab containers={latest?.containers ?? []} loaded={latest?.containersLoaded ?? false} denied={latest?.system.dockerDenied ?? false} />}
        {!waiting && subTab === "alerts" && <AlertsTab alerts={alerts} units={latest?.failedUnits ?? []} />}
      </div>
    </div>
  );
}
