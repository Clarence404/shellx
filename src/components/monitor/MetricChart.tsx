import { useRef, useState } from "react";
import { useT } from "../../i18n";

export interface ChartSeries {
  values: number[];
  color: string;
  /** Fill under the line (first series only, usually). */
  fill?: string;
  label: string;
}

interface Props {
  series: ChartSeries[];
  /** Seconds between samples, for the "Ns ago" readout. Ignored when
   *  `timestamps` is given. */
  intervalSecs: number;
  /** Sample times in ms. With these the x axis is laid out by time and
   *  the tooltip reports a real age — both matter once a window mixes
   *  2-second foreground samples with 10-second background ones. */
  timestamps?: number[];
  /** How each series value renders in the tooltip. */
  format: (v: number) => string;
  height?: number;
  /** Fixed scale ceiling; auto if omitted. */
  max?: number;
  /** Scale to the data, but only up the rungs of a fixed ladder and never
   *  past `max`. A percentage chart pinned at 0-100 is empty on a host
   *  doing 1%, and a freely auto-scaling one is unreadable because the
   *  axis moves under you — a ladder keeps the shape visible while the
   *  scale stays put until something really changes. */
  ladder?: number[];
  /** Draw the series as bands stacked on each other rather than
   *  independent lines — for a breakdown whose parts add up to a whole,
   *  like CPU time split by where it went. The tooltip still reads each
   *  series' own value, not its running total. */
  stacked?: boolean;
}

const VW = 600; // internal viewBox width; scales to container via width:100%

/**
 * A width-fluid line chart (one or two series) with a hover crosshair and
 * a tooltip reading the value(s) at that time and how long ago it was.
 * The SVG scales with its card; the stroke stays crisp via non-scaling.
 */
export function MetricChart({ series, intervalSecs, timestamps, format, height = 74, max, ladder, stacked }: Props) {
  const t = useT();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const n = Math.max(...series.map((s) => s.values.length), 0);
  // Stacked bands are drawn at their running total, so the scale has to
  // fit the sum of a column, not the tallest single series.
  const stackTops = stacked
    ? series.map((_, si) => Array.from({ length: n }, (_, i) =>
        series.slice(0, si + 1).reduce((sum, s) => sum + (s.values[i] ?? 0), 0)))
    : null;
  const peak = Math.max(0, ...(stackTops ?? series.map((s) => s.values)).flat());
  const ceil = ladder
    // A little headroom so the peak is not drawn on the frame.
    ? (ladder.find((step) => peak <= step * 0.9) ?? max ?? ladder[ladder.length - 1])
    : max ?? Math.max(1, peak);

  // With timestamps, x follows elapsed time so a gap in sampling shows
  // as a gap; without them the points are evenly spaced as before.
  const span = timestamps && timestamps.length > 1
    ? Math.max(1, timestamps[timestamps.length - 1] - timestamps[0])
    : 0;
  const xAt = (i: number) =>
    span > 0 && timestamps ? ((timestamps[i] - timestamps[0]) / span) * VW : (i / (n - 1)) * VW;

  function path(vals: number[], close: boolean): string {
    if (vals.length < 2) return "";
    const pts = vals.map((v, i) => {
      const x = xAt(i);
      const y = height - (v / ceil) * (height - 4) - 2;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    });
    let d = pts.join(" ");
    if (close) d += ` L${VW},${height} L0,${height} Z`;
    return d;
  }

  function onMove(e: React.MouseEvent) {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r || n < 2) return;
    const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    setHoverIdx(Math.round(frac * (n - 1)));
  }

  const hoverX = hoverIdx != null && n > 1 ? (xAt(hoverIdx) / VW) * 100 : 0;
  const secsAgo = hoverIdx == null ? 0
    : timestamps && timestamps.length > 0
      ? Math.round((timestamps[timestamps.length - 1] - timestamps[hoverIdx]) / 1000)
      : (n - 1 - hoverIdx) * intervalSecs;

  return (
    <div
      ref={wrapRef}
      style={{ position: "relative" }}
      onMouseMove={onMove}
      onMouseLeave={() => setHoverIdx(null)}
    >
      {/* With a moving ceiling the reader cannot judge height without
          being told what the top of the chart means — 0.9% drawn against
          a 2% scale would otherwise read as "busy". */}
      {ladder && (
        <span style={{
          position: "absolute", top: 2, right: 4, zIndex: 1,
          fontSize: 9, color: "var(--text-3)", fontFamily: "var(--font-mono)",
          pointerEvents: "none",
        }}>{format(ceil)}</span>
      )}
      <svg
        viewBox={`0 0 ${VW} ${height}`}
        preserveAspectRatio="none"
        style={{ display: "block", width: "100%", height }}
      >
        {(stacked ? series.map((s, i) => [s, i] as const).reverse() : series.map((s, i) => [s, i] as const)).map(([s, i]) => {
          // Later bands sit on top, so they are drawn first and the
          // earlier ones paint over them — each closed area reaches the
          // baseline, and the overlap is what makes the bands read.
          const drawn = stackTops ? stackTops[i] : s.values;
          return (
          <g key={i}>
            {s.fill && <path d={path(drawn, true)} fill={s.fill} stroke="none" />}
            <path
              d={path(drawn, false)}
              fill="none"
              stroke={s.color}
              strokeWidth={1.8}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
          );
        })}
      </svg>
      {hoverIdx != null && n > 1 && (
        <>
          <div style={{
            position: "absolute", top: 0, bottom: 0, width: 1,
            left: `${hoverX}%`, background: "var(--text-3)", opacity: 0.6,
            pointerEvents: "none",
          }} />
          <div style={{
            position: "absolute", top: -2,
            left: `clamp(0px, ${hoverX}% , 100%)`,
            transform: "translateX(-50%)",
            background: "var(--text-1)", color: "var(--panel-1)",
            fontSize: 10, fontFamily: "var(--font-mono)",
            padding: "3px 7px", borderRadius: 5, whiteSpace: "nowrap",
            pointerEvents: "none", zIndex: 5,
          }}>
            {series.map((s, i) => (
              <span key={i} style={{ marginRight: i < series.length - 1 ? 6 : 0 }}>
                <span style={{ color: s.color }}>■</span> {format(s.values[hoverIdx] ?? 0)}
              </span>
            ))}
            <span style={{ opacity: 0.6 }}> · {secsAgo === 0 ? t("now") : `${secsAgo}s ${t("ago")}`}</span>
          </div>
        </>
      )}
    </div>
  );
}
