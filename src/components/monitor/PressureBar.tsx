import { useT } from "../../i18n";

/** One resource's stall share. `some` is any task blocked; `full` is
 *  every runnable task blocked at once, which is the harsher reading. */
export function PressureBar({ label, some, some60, full }: {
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
