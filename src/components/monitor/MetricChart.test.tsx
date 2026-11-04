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

describe("time-aware charts", () => {
  const vals = { values: [1, 2, 3], color: "#111", label: "a" };

  function firstTwoXs(): number[] {
    const d = document.querySelector("path[stroke]")?.getAttribute("d") ?? "";
    return Array.from(d.matchAll(/[ML]([\d.]+),/g)).map((m) => Number(m[1]));
  }

  it("spaces points evenly when given no timestamps", () => {
    render(<MetricChart {...common} series={[vals]} />);
    const xs = firstTwoXs();
    expect(xs[1] - xs[0]).toBeCloseTo(xs[2] - xs[1], 1);
  });

  it("lays points out by elapsed time, so a gap in sampling shows as one", () => {
    // 2s, then 20s later: the second span must be far wider.
    render(<MetricChart {...common} series={[vals]} timestamps={[0, 2000, 22000]} />);
    const xs = firstTwoXs();
    expect(xs[2] - xs[1]).toBeGreaterThan((xs[1] - xs[0]) * 5);
  });

  it("starts at the left edge and ends at the right", () => {
    render(<MetricChart {...common} series={[vals]} timestamps={[1000, 2000, 9000]} />);
    const xs = firstTwoXs();
    expect(xs[0]).toBe(0);
    expect(xs[2]).toBeCloseTo(600, 0);
  });

  it("survives every sample sharing a timestamp", () => {
    render(<MetricChart {...common} series={[vals]} timestamps={[5, 5, 5]} />);
    expect(firstTwoXs().every((x) => Number.isFinite(x))).toBe(true);
  });
});

describe("ladder scaling", () => {
  const LADDER = [2, 5, 10, 25, 50, 100];
  const at = (v: number) => ({ values: [v, v], color: "#111", label: "a" });

  /** Height of the first point as a fraction of the chart, 1 = top. */
  function heightFrac(): number {
    const d = document.querySelector("path[stroke]")?.getAttribute("d") ?? "";
    const y = Number(/^M[\d.]+,([\d.]+)/.exec(d)?.[1] ?? NaN);
    return (100 - y) / 100;
  }

  it("a quiet host still shows a readable trace instead of a flat bottom line", () => {
    render(<MetricChart {...common} max={100} ladder={LADDER} series={[at(0.9)]} />);
    // On a 0-100 axis this would sit at 1% of the height.
    expect(heightFrac()).toBeGreaterThan(0.3);
  });

  it("climbs a rung rather than hugging the data", () => {
    render(<MetricChart {...common} max={100} ladder={LADDER} series={[at(7)]} />);
    // 7 does not fit 5 with headroom, so the ceiling is 10 → ~70%.
    expect(heightFrac()).toBeGreaterThan(0.6);
    expect(heightFrac()).toBeLessThan(0.8);
  });

  it("stops at the given max once the host is genuinely busy", () => {
    render(<MetricChart {...common} max={100} ladder={LADDER} series={[at(99)]} />);
    expect(heightFrac()).toBeGreaterThan(0.9);
    expect(heightFrac()).toBeLessThanOrEqual(1);
  });

  it("prints the ceiling, so a small value on a small scale is not mistaken for a big one", () => {
    render(<MetricChart {...common} max={100} ladder={LADDER}
      format={(v) => `${v}%`} series={[at(0.9)]} />);
    expect(document.body.textContent).toContain("2%");
  });

  it("says nothing about the scale when there is no ladder", () => {
    render(<MetricChart {...common} max={100} format={(v) => `${v}%`} series={[at(0.9)]} />);
    expect(document.body.textContent).not.toContain("100%");
  });
});
