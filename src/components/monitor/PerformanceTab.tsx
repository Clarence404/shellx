import { Cpu, MemoryStick, Network, HardDrive } from "lucide-react";
import type { MonitorSnapshot } from "../../types/monitor";
import { MetricChart } from "./MetricChart";
import { fmtKb, fmtRate, netRate, series } from "./format";
import { useT } from "../../i18n";

const cardStyle: React.CSSProperties = {
  background: "var(--panel-1)", border: "1px solid var(--border)",
  borderRadius: 12, padding: "14px 16px",
};
/** The four shares of CPU time worth naming, bottom band first. Warm
 *  colours for the two that mean "not your code running": time lost to
 *  disk waits and to the hypervisor. */
const CPU_BANDS = [
  { key: "userPct", label: "user", color: "#4c7cff", fill: "rgba(76,124,255,0.30)",
    hint: "Your processes, user space" },
  { key: "systemPct", label: "sys", color: "#14b8a6", fill: "rgba(20,184,166,0.30)",
    hint: "Kernel work on their behalf, interrupts included" },
  { key: "iowaitPct", label: "iowait", color: "#e8a33d", fill: "rgba(232,163,61,0.32)",
    hint: "Idle only because it is waiting for disk" },
  { key: "stealPct", label: "steal", color: "#e5484d", fill: "rgba(229,72,77,0.30)",
    hint: "Taken by the hypervisor — this VM asked and did not get it" },
] as const satisfies ReadonlyArray<{
  key: "userPct" | "systemPct" | "iowaitPct" | "stealPct";
  label: string; color: string; fill: string; hint: string;
}>;

/** Errors and drops per interface, shown only when there are some.
 *  These are counters since boot rather than rates: a handful of drops
 *  an hour ago still explains a stall, and a per-second figure would
 *  round them away to nothing. A clean host sees no extra row at all. */
function NetErrors({ interfaces }: { interfaces: MonitorSnapshot["network"] }) {
  const t = useT();
  const bad = interfaces.filter(
    (n) => n.rxErrors + n.rxDropped + n.txErrors + n.txDropped > 0,
  );
  if (bad.length === 0) return null;
  return (
    <div style={{
      marginTop: 9, paddingTop: 8, borderTop: "1px solid var(--border)",
      fontSize: 10.5, color: "var(--text-2)", display: "flex",
      flexDirection: "column", gap: 3,
    }}>
      {bad.map((n) => (
        <div key={n.iface} style={{ display: "flex", gap: 10 }}>
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-1)" }}>{n.iface}</span>
          <span style={{ marginLeft: "auto" }}>
            {t("errors")}{" "}
            <b style={{ color: n.rxErrors + n.txErrors > 0 ? "var(--warn)" : "var(--text-2)" }}>
              {n.rxErrors + n.txErrors}
            </b>
            {"  ·  "}
            {t("dropped")}{" "}
            <b style={{ color: n.rxDropped + n.txDropped > 0 ? "var(--error)" : "var(--text-2)" }}>
              {n.rxDropped + n.txDropped}
            </b>
          </span>
        </div>
      ))}
    </div>
  );
}

/** Pressure stall information: the share of the last 10 seconds in which
 *  at least one task was blocked waiting for each resource. It answers
 *  "is anything actually being held up" directly, where CPU% and free
 *  memory can only be read as hints. Hidden on kernels without PSI. */
function PressureRow({ pressure }: { pressure: MonitorSnapshot["pressure"] }) {
  const t = useT();
  if (!pressure) return null;
  const items = [
    { label: "CPU", v: pressure.cpu.someAvg10 },
    { label: t("Memory"), v: pressure.memory.someAvg10 },
    { label: "IO", v: pressure.io.someAvg10 },
  ];
  return (
    <div style={{
      display: "flex", gap: 10, marginTop: 9, paddingTop: 8,
      borderTop: "1px solid var(--border)",
    }}>
      <span style={{ fontSize: 10, color: "var(--text-3)", alignSelf: "center" }}
        title={t("Share of the last 10s with tasks stalled waiting on this")}>
        {t("Stalled")}
      </span>
      {items.map((it) => (
        <span key={it.label} style={{ fontSize: 10.5, color: "var(--text-2)" }}>
          {it.label}{" "}
          <b style={{
            fontVariantNumeric: "tabular-nums",
            color: it.v >= 20 ? "var(--error)" : it.v >= 5 ? "var(--warn)" : "var(--text-1)",
          }}>{it.v.toFixed(1)}%</b>
        </span>
      ))}
    </div>
  );
}

/** Socket counts by state. A CLOSE_WAIT pile is a connection leak in the
 *  application — invisible in any throughput graph. */
function TcpStates({ tcp }: { tcp: MonitorSnapshot["tcp"] }) {
  const t = useT();
  const total = tcp.established + tcp.timeWait + tcp.closeWait + tcp.listen + tcp.synRecv + tcp.other;
  if (total === 0) return null;
  const items: Array<[string, number, string | null]> = [
    ["ESTAB", tcp.established, null],
    ["TIME_WAIT", tcp.timeWait, null],
    // Sockets the peer closed that the app never did.
    ["CLOSE_WAIT", tcp.closeWait, tcp.closeWait >= 100 ? "var(--error)" : tcp.closeWait > 0 ? "var(--warn)" : null],
    ["LISTEN", tcp.listen, null],
  ];
  return (
    <div style={{
      marginTop: 9, paddingTop: 8, borderTop: "1px solid var(--border)",
      display: "flex", flexWrap: "wrap", gap: "2px 12px", fontSize: 10.5, color: "var(--text-2)",
    }}>
      {items.map(([label, n, colour]) => (
        <span key={label}>
          {label} <b style={{ color: colour ?? "var(--text-1)", fontVariantNumeric: "tabular-nums" }}>{n}</b>
        </span>
      ))}
      {tcp.retransPct > 0 && (
        <span title={t("Retransmitted segments as a share of those sent")}>
          {t("retrans")}{" "}
          <b style={{ color: tcp.retransPct >= 2 ? "var(--error)" : "var(--warn)" }}>
            {tcp.retransPct.toFixed(2)}%
          </b>
        </span>
      )}
    </div>
  );
}

/** Swap occupancy says little; swap *movement* says the box is thrashing.
 *  Shown only while pages are actually moving, so a host that merely has
 *  swap in use stays quiet. */
function SwapRates({ paging }: { paging: MonitorSnapshot["paging"] }) {
  const t = useT();
  const { swapInPerSec: si, swapOutPerSec: so, majorFaultsPerSec: mf } = paging;
  if (si < 1 && so < 1 && mf < 1) return null;
  const pages = (n: number) => `${Math.round(n)} ${t("pg/s")}`;
  return (
    <div style={{
      marginTop: 7, display: "flex", gap: 12, fontSize: 10.5, color: "var(--text-2)",
    }}>
      <span>{t("in")} <b style={{ color: si >= 100 ? "var(--warn)" : "var(--text-1)" }}>{pages(si)}</b></span>
      <span>{t("out")} <b style={{ color: so >= 100 ? "var(--error)" : "var(--text-1)" }}>{pages(so)}</b></span>
      {mf >= 1 && (
        <span title={t("Page faults that had to read from disk")}>
          {t("major faults")} <b style={{ color: "var(--text-1)" }}>{Math.round(mf)}/s</b>
        </span>
      )}
    </div>
  );
}

const headStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 7, marginBottom: 10,
};

/** Per-core load as a colour-graded grid — compact enough for 8 or 64 cores. */
function CoreHeatmap({ cores }: { cores: number[] }) {
  const t = useT();
  const cols = cores.length <= 8 ? cores.length : cores.length <= 16 ? 8 : 16;
  return (
    <>
      <div style={{
        display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 4, marginTop: 10,
      }}>
        {cores.map((v, i) => {
          const f = v / 100;
          const bg = f > 0.66 ? "#3d6cf0" : f > 0.33 ? "#6f97ff" : f > 0.05 ? "#8fb0ff" : "var(--panel-2)";
          const col = f > 0.05 ? "#fff" : "var(--text-3)";
          return (
            <div key={i} title={`C${i} · ${v.toFixed(0)}%`} style={{
              aspectRatio: "1", borderRadius: 4, display: "flex", alignItems: "center",
              justifyContent: "center", fontSize: 9, fontFamily: "var(--font-mono)",
              fontWeight: 600, background: bg, color: col,
            }}>{Math.round(v)}</div>
          );
        })}
      </div>
      <div style={{ fontSize: 9, color: "var(--text-3)", textAlign: "center", marginTop: 3 }}>
        C0 — C{cores.length - 1} · {t("per-core load (hover for value)")}
      </div>
    </>
  );
}

export function PerformanceTab({
  snapshots, intervalSecs,
}: {
  snapshots: MonitorSnapshot[];
  intervalSecs: number;
}) {
  const t = useT();
  const latest = snapshots[snapshots.length - 1];
  const stamps = snapshots.map((s) => s.ts);
  if (!latest) return null;
  const mem = latest.memory;
  const net = netRate(latest);
  const io = latest.diskIo;

  const usedKb = mem.usedKb;
  const cachedKb = mem.cachedKb;
  const freeKb = Math.max(0, mem.totalKb - usedKb - cachedKb);
  const pctOf = (kb: number) => mem.totalKb ? (kb / mem.totalKb) * 100 : 0;
  const swapPct = mem.swapTotalKb ? (mem.swapUsedKb / mem.swapTotalKb) * 100 : 0;

  return (
    <div style={{
      display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
      gap: 12, padding: "12px 16px 16px",
    }}>
      {/* CPU */}
      <div style={cardStyle}>
        <div style={headStyle}>
          <Cpu size={14} style={{ color: "var(--text-2)" }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t("CPU usage")}</span>
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-2)" }}>
            <b style={{ fontSize: 15, color: "var(--text-1)", fontVariantNumeric: "tabular-nums" }}>
              {(latest.cpu?.totalPct ?? 0).toFixed(1)}</b>%
          </span>
        </div>
        {/* Four bands rather than one line: a host at 3% busy that is
            spending 20% of its time in iowait is not an idle host, and a
            single "CPU %" cannot say so. */}
        <MetricChart
          height={74}
          intervalSecs={intervalSecs}
          timestamps={stamps}
          max={100}
          stacked
          format={(v) => `${v.toFixed(1)} %`}
          series={CPU_BANDS.map((band) => ({
            values: series(snapshots, (s) => (s.cpu ? s.cpu[band.key] : 0)),
            color: band.color,
            fill: band.fill,
            label: t(band.label),
          }))}
        />
        <div style={{
          display: "flex", flexWrap: "wrap", gap: "2px 12px",
          fontSize: 10.5, color: "var(--text-2)", marginTop: 7,
        }}>
          {CPU_BANDS.map((band) => (
            <span key={band.key} title={t(band.hint)}>
              <Dot c={band.color} />{t(band.label)}{" "}
              <b style={{ color: "var(--text-1)", fontVariantNumeric: "tabular-nums" }}>
                {(latest.cpu?.[band.key] ?? 0).toFixed(1)}%
              </b>
            </span>
          ))}
        </div>
        {latest.cpu && latest.cpu.corePct.length > 0 && <CoreHeatmap cores={latest.cpu.corePct} />}
        <PressureRow pressure={latest.pressure} />
      </div>

      {/* Memory */}
      <div style={cardStyle}>
        <div style={headStyle}>
          <MemoryStick size={14} style={{ color: "var(--text-2)" }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Memory")}</span>
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-2)" }}>
            <b style={{ fontSize: 15, color: "var(--text-1)" }}>{fmtKb(mem.availableKb)}</b> {t("available")}
          </span>
        </div>
        <div style={{
          height: 10, borderRadius: 5, overflow: "hidden", display: "flex",
          marginTop: 8, background: "var(--panel-2)",
        }}>
          <div style={{ width: `${pctOf(usedKb)}%`, background: "var(--accent)" }} />
          <div style={{ width: `${pctOf(cachedKb)}%`, background: "color-mix(in srgb, var(--accent) 45%, var(--panel-2))" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--text-2)", marginTop: 8 }}>
          <span><Dot c="var(--accent)" />{t("Used")} <b style={{ color: "var(--text-1)" }}>{fmtKb(usedKb)}</b></span>
          <span><Dot c="color-mix(in srgb, var(--accent) 45%, var(--panel-2))" />{t("Cache")} <b style={{ color: "var(--text-1)" }}>{fmtKb(cachedKb)}</b></span>
          <span title={t("Free plus the reclaimable part of cache")}>
            {t("Available")} <b style={{ color: "var(--text-1)" }}>{fmtKb(mem.availableKb)}</b>
          </span>
        </div>
        <div style={{ ...headStyle, margin: "14px 0 6px" }}>
          <span style={{ fontSize: 11, color: "var(--text-2)", fontWeight: 600 }}>Swap</span>
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-2)" }}>
            <b style={{ fontSize: 12, color: "var(--text-1)" }}>{fmtKb(mem.swapUsedKb)}</b> / {fmtKb(mem.swapTotalKb)}
          </span>
        </div>
        <div style={{ height: 10, borderRadius: 5, overflow: "hidden", background: "var(--panel-2)" }}>
          <div style={{ width: `${swapPct}%`, height: "100%", background: "var(--warn)" }} />
        </div>
        <SwapRates paging={latest.paging} />
      </div>

      {/* Network */}
      <div style={cardStyle}>
        <div style={headStyle}>
          <Network size={14} style={{ color: "var(--text-2)" }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>
            {t("Network")}{latest.network[0] ? ` · ${latest.network.map((n) => n.iface).slice(0, 2).join(", ")}` : ""}
          </span>
        </div>
        <MetricChart
          height={60}
          intervalSecs={intervalSecs}
          timestamps={stamps}
          format={(v) => fmtRate(v)}
          series={[
            { values: series(snapshots, (s) => netRate(s).rx), color: "var(--success)", label: "rx" },
            { values: series(snapshots, (s) => netRate(s).tx), color: "var(--accent)", label: "tx" },
          ]}
        />
        <DualRate
          a={{ k: t("Download"), v: fmtRate(net.rx), c: "var(--success)", tot: `${t("total")} ↓${fmtBytesTotal(latest.sinceBoot.netRxTotal)}` }}
          b={{ k: t("Upload"), v: fmtRate(net.tx), c: "var(--accent)", tot: `${t("total")} ↑${fmtBytesTotal(latest.sinceBoot.netTxTotal)}` }}
        />
        <NetErrors interfaces={latest.network} />
        <TcpStates tcp={latest.tcp} />
      </div>

      {/* Disk I/O */}
      <div style={cardStyle}>
        <div style={headStyle}>
          <HardDrive size={14} style={{ color: "var(--text-2)" }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Disk I/O")}</span>
        </div>
        <MetricChart
          height={60}
          intervalSecs={intervalSecs}
          timestamps={stamps}
          format={(v) => fmtRate(v)}
          series={[
            { values: series(snapshots, (s) => s.diskIo.readBytesPerSec), color: "var(--warn)", label: "read" },
            { values: series(snapshots, (s) => s.diskIo.writeBytesPerSec), color: "#a06be0", label: "write" },
          ]}
        />
        <DualRate
          a={{ k: t("Read"), v: fmtRate(io.readBytesPerSec), c: "var(--warn)", tot: `${t("total")} ${fmtBytesTotal(latest.sinceBoot.diskReadTotal)}` }}
          b={{ k: t("Write"), v: fmtRate(io.writeBytesPerSec), c: "#a06be0", tot: `${t("total")} ${fmtBytesTotal(latest.sinceBoot.diskWriteTotal)}` }}
        />
      </div>
    </div>
  );
}

function Dot({ c }: { c: string }) {
  return <i style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: c, marginRight: 4 }} />;
}

function DualRate({ a, b }: {
  a: { k: string; v: string; c: string; tot: string };
  b: { k: string; v: string; c: string; tot: string };
}) {
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
      {[a, b].map((h, i) => (
        <div key={i} style={{ flex: 1 }}>
          <div style={{ fontSize: 10, color: "var(--text-3)" }}><Dot c={h.c} />{h.k}</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: h.c, fontVariantNumeric: "tabular-nums" }}>{h.v}</div>
          <div style={{ fontSize: 9, color: "var(--text-3)", fontFamily: "var(--font-mono)" }}>{h.tot}</div>
        </div>
      ))}
    </div>
  );
}

function fmtBytesTotal(b: number): string {
  if (b >= 1_099_511_627_776) return `${(b / 1_099_511_627_776).toFixed(1)} TB`;
  if (b >= 1_073_741_824) return `${(b / 1_073_741_824).toFixed(1)} GB`;
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(0)} MB`;
  return `${(b / 1024).toFixed(0)} KB`;
}
