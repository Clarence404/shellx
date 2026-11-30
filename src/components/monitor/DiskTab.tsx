import type { MonitorSnapshot, DiskMount, DeviceIo } from "../../types/monitor";
import { MetricChart } from "./MetricChart";
import { fmtRate, healthOf, healthColor, series } from "./format";
import { useT } from "../../i18n";
import { PressureBar } from "./PressureBar";

const sectStyle: React.CSSProperties = {
  fontSize: 10, letterSpacing: 0.4, textTransform: "uppercase",
  color: "var(--text-3)", fontWeight: 700, margin: "2px 2px 8px",
};
const cardStyle: React.CSSProperties = {
  background: "var(--panel-1)", border: "1px solid var(--border)", borderRadius: 12,
};

function gb(mb: number): string {
  if (mb >= 1_048_576) return `${(mb / 1_048_576).toFixed(1)} TB`;
  if (mb >= 1024) return `${(mb / 1024).toFixed(0)} GB`;
  return `${mb} MB`;
}

function FsRow({ d }: { d: DiskMount }) {
  const t = useT();
  const health = healthOf(d.usePct);
  const color = healthColor[health];
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 12, padding: "11px 16px",
      borderBottom: "1px solid var(--border)",
    }}>
      <div style={{ minWidth: 140, flexShrink: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, fontFamily: "var(--font-mono)" }}>{d.target}</div>
      </div>
      <div style={{ flex: 1, minWidth: 60, height: 12, background: "var(--panel-2)", borderRadius: 6, overflow: "hidden" }}>
        <div style={{ width: `${d.usePct}%`, height: "100%", background: color, borderRadius: 6 }} />
      </div>
      <div style={{
        minWidth: 44, textAlign: "right", fontSize: 14, fontWeight: 700,
        fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color,
      }}>{d.usePct}%</div>
      <div style={{ minWidth: 170, textAlign: "right", fontSize: 11, color: "var(--text-2)" }}>
        <b style={{ color: "var(--text-1)", fontFamily: "var(--font-mono)" }}>{gb(d.usedMb)}</b> / {gb(d.sizeMb)}
        · {t("free")} {gb(d.availMb)}
        {/* Inodes run out on their own schedule: a filesystem full of
            small files refuses writes while this row still shows space
            to spare, so it is only worth the pixels once it gets high. */}
        {d.inodePct != null && d.inodePct >= 75 && (
          <span
            title={t("Inode use — writes fail at 100% even with bytes free")}
            style={{
              marginLeft: 8, fontWeight: 700,
              color: d.inodePct >= 90 ? "var(--error)" : "var(--warn)",
            }}
          >inode {d.inodePct}%</span>
        )}
      </div>
    </div>
  );
}

export function DiskTab({
  snapshots, intervalSecs,
}: {
  snapshots: MonitorSnapshot[];
  intervalSecs: number;
}) {
  const t = useT();
  const latest = snapshots[snapshots.length - 1];
  const stamps = snapshots.map((s) => s.ts);
  if (!latest) return null;
  const io = latest.diskIo;

  return (
    <div style={{ padding: "12px 16px 16px" }}>
      <div style={sectStyle}>{t("Filesystem usage")}</div>
      <div style={{ ...cardStyle, marginBottom: 12, overflow: "hidden" }}>
        {latest.diskTotals.sizeMb > 0 && (
          // The rows below answer "is anything full"; this answers "how
          // big is this machine", which no row does — and which adding
          // them up by eye gets wrong, since tmpfs is RAM and a bind
          // mount reports its device twice.
          <div style={{
            display: "flex", alignItems: "baseline", gap: 10,
            padding: "10px 16px", borderBottom: "1px solid var(--border)",
            background: "var(--panel-2)",
          }}>
            <span style={{ fontSize: 11, color: "var(--text-3)", fontWeight: 700, letterSpacing: 0.3, textTransform: "uppercase" }}>
              {t("Total")}
            </span>
            <span style={{ fontSize: 15, fontWeight: 700, fontFamily: "var(--font-mono)", color: "var(--text-1)" }}>
              {gb(latest.diskTotals.sizeMb)}
            </span>
            <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--text-2)" }}>
              {t("used")} <b style={{ color: healthColor[healthOf(latest.diskTotals.usePct)], fontFamily: "var(--font-mono)" }}>
                {gb(latest.diskTotals.usedMb)} ({latest.diskTotals.usePct}%)
              </b>
              {" · "}{t("free")} <b style={{ color: "var(--text-1)", fontFamily: "var(--font-mono)" }}>{gb(latest.diskTotals.availMb)}</b>
            </span>
          </div>
        )}
        {latest.disks.length === 0 ? (
          <div style={{ padding: "18px", textAlign: "center", color: "var(--text-3)", fontSize: 12 }}>
            {t("No mounted filesystems reported.")}
          </div>
        ) : latest.disks.map((d, i) => (
          <div key={d.target} style={i === latest.disks.length - 1 ? { } : {}}>
            <FsRow d={d} />
          </div>
        ))}
      </div>

      {latest.pressure && (
        <>
          <div style={sectStyle}>{t("I/O pressure")}</div>
          <div style={{ ...cardStyle, marginBottom: 12, padding: "14px 16px" }}>
            <PressureBar
              label={t("Stalled on I/O")}
              some={latest.pressure.io.someAvg10}
              some60={latest.pressure.io.someAvg60}
              full={latest.pressure.io.fullAvg10}
            />
            <div style={{ fontSize: 10.5, color: "var(--text-3)", marginTop: 2, lineHeight: 1.5 }}>
              {t("Time tasks spent blocked on storage. This is the reading that says a slow disk is actually holding the host up.")}
            </div>
          </div>
        </>
      )}

      {latest.deviceIo.length > 0 && (
        <>
          <div style={sectStyle}>{t("Per device")}</div>
          <div style={{ ...cardStyle, marginBottom: 12, overflow: "hidden" }}>
            <DeviceTable devices={latest.deviceIo} />
          </div>
        </>
      )}

      <div style={sectStyle}>{t("Disk I/O")}</div>
      <div style={{ ...cardStyle, padding: "14px 16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Throughput")}</span>
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-2)" }}>
            {t("total")} <b style={{ color: "var(--text-1)" }}>{fmtRate(io.readBytesPerSec + io.writeBytesPerSec)}</b>
          </span>
        </div>
        <MetricChart
          height={74}
          intervalSecs={intervalSecs}
          timestamps={stamps}
          format={(v) => fmtRate(v)}
          series={[
            { values: series(snapshots, (s) => s.diskIo.readBytesPerSec), color: "var(--warn)", label: "read" },
            { values: series(snapshots, (s) => s.diskIo.writeBytesPerSec), color: "#a06be0", label: "write" },
          ]}
        />
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <Rate k={t("Read")} v={fmtRate(io.readBytesPerSec)} c="var(--warn)" tot={`${t("total")} ${gbBytes(latest.sinceBoot.diskReadTotal)}`} />
          <Rate k={t("Write")} v={fmtRate(io.writeBytesPerSec)} c="#a06be0" tot={`${t("total")} ${gbBytes(latest.sinceBoot.diskWriteTotal)}`} />
        </div>
      </div>
    </div>
  );
}

/** Saturation and latency, the two readings a throughput total hides: a
 *  device can be pinned at 100% util with a 200 ms wait while the summed
 *  transfer rate across the host looks like nothing is happening. */
function DeviceTable({ devices }: { devices: DeviceIo[] }) {
  const t = useT();
  const th: React.CSSProperties = {
    textAlign: "right", fontSize: 10, letterSpacing: 0.3, textTransform: "uppercase",
    color: "var(--text-3)", fontWeight: 700, padding: "8px 12px", whiteSpace: "nowrap",
  };
  const td: React.CSSProperties = {
    textAlign: "right", fontSize: 11.5, padding: "7px 12px",
    fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums",
    borderTop: "1px solid var(--border)", whiteSpace: "nowrap",
  };
  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead>
        <tr>
          <th style={{ ...th, textAlign: "left" }}>{t("Device")}</th>
          <th style={th} title={t("Share of time with a request in flight")}>%util</th>
          <th style={th} title={t("Mean request wait, queue time included")}>await</th>
          <th style={th}>IOPS</th>
          <th style={th}>{t("Read")}</th>
          <th style={th}>{t("Write")}</th>
        </tr>
      </thead>
      <tbody>
        {devices.map((d) => (
          <tr key={d.name}>
            <td style={{ ...td, textAlign: "left", fontWeight: 600 }}>{d.name}</td>
            <td style={{ ...td, color: utilColor(d.utilPct), fontWeight: d.utilPct >= 80 ? 700 : 400 }}>
              {d.utilPct.toFixed(0)}%
            </td>
            <td style={{ ...td, color: awaitColor(d.awaitMs), fontWeight: d.awaitMs >= 100 ? 700 : 400 }}>
              {d.awaitMs < 10 ? d.awaitMs.toFixed(1) : d.awaitMs.toFixed(0)} ms
            </td>
            <td style={td}>{Math.round(d.readIops + d.writeIops)}</td>
            <td style={td}>{fmtRate(d.readBytesPerSec)}</td>
            <td style={td}>{fmtRate(d.writeBytesPerSec)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A device past 80% of the interval busy has little headroom left. */
function utilColor(pct: number): string {
  if (pct >= 80) return "var(--error)";
  if (pct >= 50) return "var(--warn)";
  return "var(--text-1)";
}

/** Rough bands for spinning rust and SSDs alike: single-digit ms is
 *  healthy, 100 ms+ means requests are piling up behind the device. */
function awaitColor(ms: number): string {
  if (ms >= 100) return "var(--error)";
  if (ms >= 20) return "var(--warn)";
  return "var(--text-1)";
}

function Rate({ k, v, c, tot }: { k: string; v: string; c: string; tot: string }) {
  return (
    <div style={{ flex: 1 }}>
      <div style={{ fontSize: 10, color: "var(--text-3)" }}>
        <i style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: c, marginRight: 4 }} />{k}
      </div>
      <div style={{ fontSize: 18, fontWeight: 700, color: c, fontVariantNumeric: "tabular-nums" }}>{v}</div>
      <div style={{ fontSize: 9, color: "var(--text-3)", fontFamily: "var(--font-mono)" }}>{tot}</div>
    </div>
  );
}
function gbBytes(b: number): string {
  if (b >= 1_099_511_627_776) return `${(b / 1_099_511_627_776).toFixed(1)} TB`;
  if (b >= 1_073_741_824) return `${(b / 1_073_741_824).toFixed(1)} GB`;
  return `${(b / 1_048_576).toFixed(0)} MB`;
}
