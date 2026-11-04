import { useT } from "../../i18n";

/** Column count that keeps the cells a sane size from 2 cores to 64. */
function columnsFor(n: number): number {
  if (n <= 8) return n;
  if (n <= 16) return 8;
  return 16;
}

/**
 * Per-core utilisation as a column of partially filled cells.
 *
 * The fill is what carries the reading: a grid of bare numbers (which is
 * what this was) is unreadable at a glance, and on a quiet host every
 * cell rounds to "0" or "1" and says nothing at all. With a fill, one
 * core pinned while the rest idle — the signature of a single-threaded
 * bottleneck — is obvious without reading a digit.
 */
export function CoreHeatmap({ cores }: { cores: number[] }) {
  const t = useT();
  const cols = columnsFor(cores.length);
  const busiest = Math.max(...cores, 0);
  return (
    <>
      <div style={{
        display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gap: 4, marginTop: 10,
      }}>
        {cores.map((v, i) => {
          const pct = Math.max(0, Math.min(100, v));
          // Hot cores get a stronger fill so a busy one stands out from
          // several merely-active ones.
          const fill = pct >= 80 ? "#3d6cf0" : pct >= 40 ? "#6f97ff" : "#9dbaff";
          return (
            <div
              key={i}
              title={`C${i} · ${pct.toFixed(1)}%`}
              style={{
                position: "relative", height: 34, borderRadius: 4,
                background: "var(--panel-2)", overflow: "hidden",
              }}
            >
              <div style={{
                position: "absolute", left: 0, right: 0, bottom: 0,
                height: pct > 0 ? `max(2px, ${pct}%)` : 0, background: fill,
                transition: "height 300ms ease",
              }} />
              <span style={{
                position: "absolute", inset: 0, display: "flex",
                alignItems: "center", justifyContent: "center",
                fontSize: 9, fontFamily: "var(--font-mono)", fontWeight: 600,
                // Dark text over a short fill, white once the fill reaches
                // the middle of the cell where the digits sit.
                color: pct >= 55 ? "#fff" : "var(--text-2)",
              }}>
                {/* One decimal below 10 so a quiet core is not just "0". */}
                {pct < 10 ? pct.toFixed(1) : Math.round(pct)}
              </span>
            </div>
          );
        })}
      </div>
      <div style={{ fontSize: 9, color: "var(--text-3)", marginTop: 5 }}>
        C0 — C{cores.length - 1} · {t("per-core usage %")}
        {busiest >= 80 && (
          <span style={{ color: "var(--warn)" }}> · {t("busiest")} {busiest.toFixed(0)}%</span>
        )}
      </div>
    </>
  );
}
