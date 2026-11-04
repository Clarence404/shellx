import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { usePaneRail, loadCollapsed, saveCollapsed } from "./paneRail";

beforeEach(() => {
  localStorage.clear();
  usePaneRail.setState({ collapsed: false });
});
afterEach(() => vi.restoreAllMocks());

describe("pane activity rail", () => {
  it("starts showing", () => {
    expect(loadCollapsed()).toBe(false);
  });

  it("toggling writes the choice straight through", () => {
    usePaneRail.getState().toggle();
    expect(usePaneRail.getState().collapsed).toBe(true);
    expect(loadCollapsed()).toBe(true);

    usePaneRail.getState().toggle();
    expect(usePaneRail.getState().collapsed).toBe(false);
    expect(loadCollapsed()).toBe(false);
  });

  it("showing again clears the key rather than storing a falsy one", () => {
    saveCollapsed(true);
    saveCollapsed(false);
    expect(localStorage.getItem("shellx.paneRailCollapsed")).toBeNull();
  });

  it("a stored value other than 1 means showing", () => {
    localStorage.setItem("shellx.paneRailCollapsed", "yes please");
    expect(loadCollapsed()).toBe(false);
  });

  it("survives storage that throws — private mode must not take the app down", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    expect(loadCollapsed()).toBe(false);
    expect(() => saveCollapsed(true)).not.toThrow();
  });
});
