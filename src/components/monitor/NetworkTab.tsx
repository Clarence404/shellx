import { Network } from "lucide-react";
import type { MonitorSnapshot } from "../../types/monitor";
import { MetricChart } from "./MetricChart";
import { fmtRate, netRate, series } from "./format";
import { useT } from "../../i18n";

const card: React.CSSProperties = {
  background: "var(--panel-1)", border: "1px solid var(--border)",
  borderRadius: 12, padding: "14px 16px",
};
const sect: React.CSSProperties = {
  fontSize: 10, letterSpacing: 0.4, textTransform: "uppercase",
  color: "var(--text-3)", fontWeight: 700, margin: "2px 2px 8px",
};
const th: React.CSSProperties = {
  textAlign: "right", fontSize: 10, letterSpacing: 0.3, textTransform: "uppercase",
  color: "var(--text-3)", fontWeight: 700, padding: "6px 10px", whiteSpace: "nowrap",
};
const td: React.CSSProperties = {
  textAlign: "right", fontSize: 11.5, padding: "6px 10px",
  fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums",
  borderTop: "1px solid var(--border)", whiteSpace: "nowrap",
};

/**
 * Network in depth: every interface rather than a single summed rate,
 * the error and drop counters that throughput hides, and the socket
 * state spread where a connection leak actually shows up.
 */
export function NetworkTab({ snapshots, intervalSecs }: {
  snapshots: MonitorSnapshot[];
  intervalSecs: number;
}) {
  const t = useT();
  const latest = snapshots[snapshots.length - 1];
  if (!latest) return null;
  const stamps = snapshots.map((s) => s.ts);
  const total = netRate(latest);
  const tcp = latest.tcp;
  const sockets = tcp.established + tcp.timeWait + tcp.closeWait + tcp.listen + tcp.synRecv + tcp.other;

  return (
    <div style={{ padding: "12px 16px 16px" }}>
      <div style={sect}>{t("Throughput")}</div>
      <div style={{ ...card, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
          <Network size={14} style={{ color: "var(--text-2)" }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t("All interfaces")}</span>
          <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-2)" }}>
            ↓<b style={{ color: "var(--text-1)" }}>{fmtRate(total.rx)}</b>
            {"  "}↑<b style={{ color: "var(--text-1)" }}>{fmtRate(total.tx)}</b>
          </span>
        </div>
        <MetricChart
          height={120}
          intervalSecs={intervalSecs}
          timestamps={stamps}
          format={(v) => fmtRate(v)}
          series={[
            { values: series(snapshots, (s) => netRate(s).rx), color: "var(--success)", label: t("Downlink") },
            { values: series(snapshots, (s) => netRate(s).tx), color: "var(--accent)", label: t("Uplink") },
          ]}
        />
      </div>

      <div style={sect}>{t("Per interface")}</div>
      <div style={{ ...card, padding: 0, marginBottom: 12, overflow: "hidden" }}>
        {latest.network.length === 0 ? (
          <Empty text={t("No interfaces reported.")} />
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }}>{t("Interface")}</th>
                <th style={th}>↓</th>
                <th style={th}>↑</th>
                <th style={th} title={t("Counted since boot, not per second")}>{t("rx err")}</th>
                <th style={th}>{t("rx drop")}</th>
                <th style={th}>{t("tx err")}</th>
                <th style={th}>{t("tx drop")}</th>
              </tr>
            </thead>
            <tbody>
              {latest.network.map((n) => (
                <tr key={n.iface}>
                  <td style={{ ...td, textAlign: "left", fontWeight: 600 }}>{n.iface}</td>
                  <td style={td}>{fmtRate(n.rxBytesPerSec)}</td>
                  <td style={td}>{fmtRate(n.txBytesPerSec)}</td>
                  <Count n={n.rxErrors} />
                  <Count n={n.rxDropped} loud />
                  <Count n={n.txErrors} />
                  <Count n={n.txDropped} loud />
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div style={sect}>{t("TCP sockets")}</div>
      <div style={card}>
        {sockets === 0 ? (
          <Empty text={t("No socket counts reported — this host has no `ss` on PATH.")} />
        ) : (
          <>
            <div style={{
              display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 10,
            }}>
              <Sock k="ESTABLISHED" n={tcp.established} />
              <Sock k="TIME_WAIT" n={tcp.timeWait}
                hint={t("Normal after a connection closes; a large number is usually harmless")} />
              {/* The peer closed and the application never did. */}
              <Sock k="CLOSE_WAIT" n={tcp.closeWait}
                colour={tcp.closeWait >= 100 ? "var(--error)" : tcp.closeWait > 0 ? "var(--warn)" : undefined}
                hint={t("Sockets the far end closed that this host never did — a climbing count is a leak in the application")} />
              <Sock k="LISTEN" n={tcp.listen} />
              {tcp.synRecv > 0 && <Sock k="SYN_RECV" n={tcp.synRecv} />}
              {tcp.other > 0 && <Sock k={t("other")} n={tcp.other} />}
            </div>
            {tcp.retransPct > 0 && (
              <div style={{ marginTop: 12, fontSize: 11, color: "var(--text-2)" }}>
                {t("Retransmitted")}{" "}
                <b style={{ color: tcp.retransPct >= 2 ? "var(--error)" : "var(--warn)" }}>
                  {tcp.retransPct.toFixed(2)}%
                </b>{" "}
                <span style={{ color: "var(--text-3)" }}>
                  {t("of segments sent this interval — sustained above 1% points at the path, not the host")}
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Counters stay black at zero so the eye only catches the ones above it. */
function Count({ n, loud }: { n: number; loud?: boolean }) {
  const colour = n === 0 ? "var(--text-3)" : loud ? "var(--error)" : "var(--warn)";
  return <td style={{ ...td, color: colour, fontWeight: n > 0 ? 700 : 400 }}>{n}</td>;
}

function Sock({ k, n, colour, hint }: { k: string; n: number; colour?: string; hint?: string }) {
  return (
    <div title={hint} style={{
      background: "var(--panel-2)", borderRadius: 8, padding: "8px 10px",
    }}>
      <div style={{ fontSize: 9.5, color: "var(--text-3)", letterSpacing: 0.3 }}>{k}</div>
      <div style={{
        fontSize: 17, fontWeight: 700, fontFamily: "var(--font-mono)",
        fontVariantNumeric: "tabular-nums", color: colour ?? "var(--text-1)",
      }}>{n}</div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div style={{
      padding: "18px 10px", textAlign: "center", color: "var(--text-3)", fontSize: 11.5,
    }}>{text}</div>
  );
}
