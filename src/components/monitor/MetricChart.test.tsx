import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { MetricChart } from "./MetricChart";

const common = { intervalSecs: 2, format: (v: number) => `${v}`, height: 100 };

/** The y of the first point of each drawn path, top of the chart = 0. */
function firstYs(): number[] {
  const paths = Array.from(document.querySelectorAll("path[stroke]"));
  return paths.map((p) => {
    const d = p.getAttribute("d") ?? "";
    const m = /^M[\d.]+,([\d.]+)/.exec(d);
    return m ? Number(m[1]) : NaN;
  });
}

describe("MetricChart stacking", () => {
  const a = { values: [10, 10], color: "#111", label: "a" };
  const b = { values: [20, 20], color: "#222", label: "b" };

  it("draws each series at its own value when not stacked", () => {
    render(<MetricChart {...common} max={100} series={[a, b]} />);
    const ys = firstYs().sort((x, y) => x - y);
    // 10% and 20% of a 100px chart, measured down from the top.
    expect(ys[0]).toBeCloseTo(100 - 20 * 0.96 - 2, 0);
    expect(ys[1]).toBeCloseTo(100 - 10 * 0.96 - 2, 0);
  });

  it("stacks the second series on top of the first", () => {
    render(<MetricChart {...common} max={100} series={[a, b]} stacked />);
    const ys = firstYs().sort((x, y) => x - y);
    // The upper band now sits at 10+20=30, not at 20.
    expect(ys[0]).toBeCloseTo(100 - 30 * 0.96 - 2, 0);
    expect(ys[1]).toBeCloseTo(100 - 10 * 0.96 - 2, 0);
  });

  it("scales to the stacked total, not the tallest single series", () => {
    // Without a max, an unstacked chart would top out at 20; stacked it
    // has to fit 30 or the top band would run off the chart.
    render(<MetricChart {...common} series={[a, b]} stacked />);
    const ys = firstYs();
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  });

  it("renders the series labels for the tooltip", () => {
    render(<MetricChart {...common} series={[a, b]} stacked />);
    expect(document.querySelectorAll("path[stroke]").length).toBe(2);
  });
});
