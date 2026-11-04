import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ContainerTab } from "./ContainerTab";
import type { ContainerRow } from "../../types/monitor";

function row(over: Partial<ContainerRow> = {}): ContainerRow {
  return {
    name: "redis", image: "redis:6", state: "running", healthy: null,
    cpuPct: 1, memUsedBytes: 1000, memLimitBytes: 8000,
    netIo: "37.3GB / 283MB", blockIo: "582GB / 816GB", ...over,
  };
}

describe("the paired docker columns", () => {
  it("splits one slashed string into a labelled line each", () => {
    render(<ContainerTab containers={[row()]} loaded denied={false} />);
    // Both halves present, and each carries its own direction marker.
    expect(screen.getByText("37.3GB")).toBeInTheDocument();
    expect(screen.getByText("283MB")).toBeInTheDocument();
    expect(screen.getByText("↓")).toBeInTheDocument();
    expect(screen.getByText("↑")).toBeInTheDocument();
  });

  it("labels block I/O as read and write, not up and down", () => {
    render(<ContainerTab containers={[row()]} loaded denied={false} />);
    expect(screen.getByText("R")).toBeInTheDocument();
    expect(screen.getByText("W")).toBeInTheDocument();
  });

  it("shows a dash when docker reported nothing", () => {
    render(<ContainerTab containers={[row({ netIo: "", blockIo: "" })]} loaded denied={false} />);
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  it("copes with a single value and no slash", () => {
    render(<ContainerTab containers={[row({ netIo: "42MB" })]} loaded denied={false} />);
    expect(screen.getByText("42MB")).toBeInTheDocument();
  });
});
