import { Cpu } from "lucide-react";
import type { MonitorSnapshot } from "../../types/monitor";
import { MetricChart } from "./MetricChart";
import { CoreHeatmap } from "./CoreHeatmap";
import { series } from "./format";
import { useT } from "../../i18n";

const card: React.CSSProperties = {
  background: "var(--panel-1)", border: "1px solid var(--border)",
  borderRadius: 12, padding: "14px 16px",
};
const sect: React.CSSProperties = {
  fontSize: 10, letterSpacing: 0.4, textTransform: "uppercase",
  color: "var(--text-3)", fontWeight: 700, margin: "2px 2px 8px",
};

/** The four shares of CPU time, bottom band first. Warm colours mark the
 *  two that mean "not your code running". */
export const CPU_BANDS = [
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

/**
 * CPU in depth: where the time went, how evenly it is spread over cores,
 * how much of it was spent stalled, and how that compares with the run
 * queue. Reached from the CPU tile on the overview.
 */
export function CpuTab({ snapshots, intervalSecs }: {
  snapshots: MonitorSnapshot[];
  intervalSecs: number;
}) {
  const t = useT();
  const latest = snapshots[snapshots.length - 1];
  if (!latest) return null;
  const stamps = snapshots.map((s) => s.ts);
  const cores = latest.cpu?.corePct.length ?? 0;
  const p = latest.pressure;

  return (
    <div style={{ padding: "12px 16px 16px" }}>
      <div style={sect}>{t("Where the time went")}</div>
      <div style={{ ...card, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
          <Cpu size={14} style={{ color: "var(--text-2)" }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t("CPU usage")}</span>
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-2)" }}>
            <b style={{ fontSize: 17, color: "var(--text-1)", fontVariantNumeric: "tabular-nums" }}>
              {(latest.cpu?.totalPct ?? 0).toFixed(1)}</b>%
          </span>
        </div>
        <MetricChart
          height={150}
          intervalSecs={intervalSecs}
          timestamps={stamps}
          max={100}
          ladder={[2, 5, 10, 25, 50, 100]}
          stacked
          format={(v) => `${v.toFixed(1)} %`}
          series={CPU_BANDS.map((b) => ({
            values: series(snapshots, (s) => (s.cpu ? s.cpu[b.key] : 0)),
            color: b.color, fill: b.fill, label: t(b.label),
          }))}
        />
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px", marginTop: 10 }}>
          {CPU_BANDS.map((b) => (
            <span key={b.key} title={t(b.hint)} style={{ fontSize: 11, color: "var(--text-2)" }}>
              <i style={{
                display: "inline-block", width: 9, height: 9, borderRadius: 2,
                background: b.color, marginRight: 5, verticalAlign: -1,
              }} />
              {t(b.label)}{" "}
              <b style={{ color: "var(--text-1)", fontVariantNumeric: "tabular-nums" }}>
                {(latest.cpu?.[b.key] ?? 0).toFixed(1)}%
              </b>
            </span>
          ))}
        </div>
      </div>

      <div style={{
        display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 12,
      }}>
        <div>
          <div style={sect}>{t("Per core")}</div>
          <div style={card}>
            {cores > 0
              ? <CoreHeatmap cores={latest.cpu!.corePct} />
              : <Empty text={t("No per-core data reported.")} />}
          </div>
        </div>

        <div>
          <div style={sect}>{t("Pressure")}</div>
          <div style={card}>
            {p ? (
              <>
                <PressureBar label="CPU" some={p.cpu.someAvg10} some60={p.cpu.someAvg60} />
                <PressureBar label={t("Memory")} some={p.memory.someAvg10} some60={p.memory.someAvg60} full={p.memory.fullAvg10} />
                <PressureBar label="IO" some={p.io.someAvg10} some60={p.io.someAvg60} full={p.io.fullAvg10} />
                <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 9, lineHeight: 1.5 }}>
                  {t("The share of the last 10 seconds in which at least one task was blocked waiting for this resource. \"all\" is the share where nothing could run at all.")}
                </div>
              </>
            ) : (
              <Empty text={t("This kernel does not report pressure stall information (needs 4.20+).")} />
            )}
          </div>
        </div>

        <div>
          <div style={sect}>{t("Load average")}</div>
          <div style={card}>
            {latest.load ? (
              <>
                <div style={{
                  display: "flex", gap: 16, fontSize: 20, fontWeight: 700,
                  fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums",
                }}>
                  <span>{latest.load.one.toFixed(2)}</span>
                  <span style={{ color: "var(--text-2)" }}>{latest.load.five.toFixed(2)}</span>
                  <span style={{ color: "var(--text-3)" }}>{latest.load.fifteen.toFixed(2)}</span>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 4 }}>
                  1 / 5 / 15 {t("min")} · {cores} {t("cores")}
                </div>
                {cores > 0 && (
                  <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 9 }}>
                    {t("Per core")}{" "}
                    <b style={{
                      color: latest.load.one / cores >= 1 ? "var(--error)"
                        : latest.load.one / cores >= 0.7 ? "var(--warn)" : "var(--text-1)",
                    }}>{(latest.load.one / cores).toFixed(2)}</b>
                    <span style={{ color: "var(--text-3)" }}>
                      {" "}— {t("above 1 means tasks are queuing for a core")}
                    </span>
                  </div>
                )}
              </>
            ) : <Empty text={t("No load average reported.")} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** One resource's stall share. `some` is any task blocked; `full` is
 *  every runnable task blocked at once, which is the harsher reading. */
function PressureBar({ label, some, some60, full }: {
  label: string; some: number; some60: number; full?: number;
}) {
  const t = useT();
  const colour = some >= 20 ? "var(--error)" : some >= 5 ? "var(--warn)" : "var(--accent)";
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, fontSize: 11 }}>
        <span style={{ fontWeight: 600 }}>{label}</span>
        <b style={{ color: colour, fontVariantNumeric: "tabular-nums", fontSize: 13 }}>
          {some.toFixed(1)}%
        </b>
        <span style={{ marginLeft: "auto", color: "var(--text-3)", fontSize: 10 }}>
          60s {some60.toFixed(1)}%
          {full != null && full > 0 && <> · {t("all")} {full.toFixed(1)}%</>}
        </span>
      </div>
      <div style={{
        height: 6, borderRadius: 3, background: "var(--panel-2)",
        overflow: "hidden", marginTop: 4,
      }}>
        <div style={{ width: `${Math.min(100, some)}%`, height: "100%", background: colour }} />
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div style={{
      padding: "18px 4px", textAlign: "center", color: "var(--text-3)",
      fontSize: 11.5, lineHeight: 1.5,
    }}>{text}</div>
  );
}
