import { useT } from "../../i18n";

/** Per-core load as a colour-graded grid — compact enough for 8 or 64 cores. */
export function CoreHeatmap({ cores }: { cores: number[] }) {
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

