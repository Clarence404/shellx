import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { usePaneRail, loadCollapsed, saveCollapsed, foldHintAcknowledged, acknowledgeFoldHint, toggleRail } from "./paneRail";
import { useToasts } from "./toasts";

beforeEach(() => {
  localStorage.clear();
  usePaneRail.setState({ collapsed: false });
  useToasts.setState({ toasts: [] });
});
afterEach(() => vi.restoreAllMocks());

describe("pane activity rail", () => {
  it("starts showing", () => {
    expect(loadCollapsed()).toBe(false);
  });

  it("a machine that has never folded it gets it open", async () => {
    // The store reads storage once, at module load — so this is the
    // only honest way to assert the out-of-the-box state.
    localStorage.clear();
    vi.resetModules();
    const fresh = await import("./paneRail");
    expect(fresh.usePaneRail.getState().collapsed).toBe(false);
  });

  it("only an exact stored 1 folds it, so junk opens rather than hides", async () => {
    localStorage.setItem("shellx.paneRailCollapsed", "true");
    vi.resetModules();
    const fresh = await import("./paneRail");
    expect(fresh.usePaneRail.getState().collapsed).toBe(false);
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
  it("hints on every fold until someone presses Got it", () => {
    toggleRail();                      // fold
    expect(useToasts.getState().toasts).toHaveLength(1);

    // Closed, clicked away or timed out — none of those is an answer.
    useToasts.setState({ toasts: [] });
    toggleRail();                      // unfold
    toggleRail();                      // fold again
    expect(useToasts.getState().toasts).toHaveLength(1);
  });

  it("the button is the only thing that stops it", () => {
    toggleRail();
    const toast = useToasts.getState().toasts[0];
    expect(toast.action).toBeDefined();
    toast.action!.onClick();
    expect(foldHintAcknowledged()).toBe(true);

    useToasts.setState({ toasts: [] });
    toggleRail();                      // unfold
    toggleRail();                      // fold again
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("says nothing when the rail comes back", () => {
    usePaneRail.setState({ collapsed: true });
    toggleRail();
    expect(usePaneRail.getState().collapsed).toBe(false);
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it("an acknowledgement outlives the window", () => {
    acknowledgeFoldHint();
    expect(foldHintAcknowledged()).toBe(true);
    expect(localStorage.getItem("shellx.paneRailHintAck")).toBe("1");
  });

  it("with no storage it asks again rather than going quiet", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    acknowledgeFoldHint();
    // Failing towards "ask again" beats failing towards a pane nobody
    // knows how to switch.
    expect(foldHintAcknowledged()).toBe(false);
  });
});
