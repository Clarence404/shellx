import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { usePaneRail, loadCollapsed, saveCollapsed, takeFirstFoldHint, toggleRail, resetFoldHintForTests } from "./paneRail";
import { useToasts } from "./toasts";

beforeEach(() => {
  localStorage.clear();
  usePaneRail.setState({ collapsed: false });
  useToasts.setState({ toasts: [] });
  resetFoldHintForTests();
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

describe("folding away to nothing", () => {
  it("says where the way back is, the first time only", () => {
    toggleRail();
    expect(usePaneRail.getState().collapsed).toBe(true);
    expect(useToasts.getState().toasts).toHaveLength(1);

    toggleRail();            // unfold
    toggleRail();            // fold again
    // Once is enough: after that the menu and Ctrl+1..4 are how this
    // person works, and a toast every time is nagging.
    expect(useToasts.getState().toasts).toHaveLength(1);
  });

  it("says nothing when the rail comes back", () => {
    usePaneRail.setState({ collapsed: true });
    toggleRail();
    expect(usePaneRail.getState().collapsed).toBe(false);
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("the hint is a one-shot that marks itself seen", () => {
    expect(takeFirstFoldHint()).toBe(true);
    expect(takeFirstFoldHint()).toBe(false);
  });

  it("with no storage it still hints once, and only once, per run", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    // The in-memory guard is what stops a hint on every single fold when
    // localStorage is unavailable or has just been wiped.
    expect(takeFirstFoldHint()).toBe(true);
    expect(takeFirstFoldHint()).toBe(false);
  });

  it("a wiped store does not bring the hint back inside the same run", () => {
    expect(takeFirstFoldHint()).toBe(true);
    localStorage.clear();
    expect(takeFirstFoldHint()).toBe(false);
  });
});
