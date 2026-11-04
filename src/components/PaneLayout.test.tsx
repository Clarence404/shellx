import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PaneLayout } from "./PaneLayout";
import { useSessions } from "../state/sessions";
import { usePaneDrag } from "../state/paneDrag";
import { usePaneRail } from "../state/paneRail";
import * as tree from "../state/paneTree";
import type { ConnectionInfo } from "../types/connection";

vi.mock("../ipc/settings", () => ({
  loadSettings: vi.fn().mockResolvedValue(null),
  saveSettings: vi.fn().mockResolvedValue(undefined),
}));

function session(id: string, label: string): ConnectionInfo {
  return { id, label, kind: "ssh", host_id: null, state: "active" } as ConnectionInfo;
}

describe("PaneLayout", () => {
  beforeEach(() => {
    useSessions.setState({
      sessions: [session("a", "ubuntu"), session("b", "db01"), session("c", "web-01")],
      activeId: "a",
      layout: null,
      activeActivity: {},
    });
    usePaneDrag.getState().end();
    localStorage.clear();
    usePaneRail.setState({ collapsed: false });
  });
  afterEach(cleanup);

  it("gives a lone pane a rail, and no header row to go with it", () => {
    render(<PaneLayout />);
    expect(document.querySelectorAll("[data-pane-id]")).toHaveLength(1);
    // One pane has nothing to be told apart from and nowhere to pop to,
    // so it gets no header — the rail alone.
    expect(screen.queryByTitle("Remove from layout")).toBeNull();
    fireEvent.click(screen.getByLabelText("Files"));
    expect(useSessions.getState().activeActivity["a"]).toBe("files");
  });

  it("keeps the rail in the same place whatever the pane is showing", () => {
    useSessions.setState({ activeActivity: { a: "files" } });
    render(<PaneLayout />);
    // The whole point of the rail: leaving the terminal must not move it,
    // so the way back is where it always was.
    expect(screen.getByLabelText("Terminal")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Terminal"));
    expect(useSessions.getState().activeActivity["a"]).toBe("terminal");
  });

  it("the rail sits beside the body, so nothing is drawn underneath it", () => {
    render(<PaneLayout />);
    const pane = document.querySelector('[data-pane-id="a"]')!;
    const rail = pane.querySelector("[data-pane-activities]") as HTMLElement;
    // Siblings in one flex row — an absolutely positioned rail would
    // cover the right edge of a file listing or a chart.
    expect(rail.previousElementSibling).toBe(pane.querySelector('[data-surface="a"]')!.parentElement);
    expect(rail.style.position).not.toBe("absolute");
  });

  it("folding the rail leaves nothing behind, not even a handle", () => {
    render(<PaneLayout />);
    fireEvent.click(screen.getByLabelText("Hide the activity rail"));
    expect(screen.queryByLabelText("Files")).toBeNull();
    expect(document.querySelector("[data-pane-activities]")).toBeNull();
  });

  it("folding the rail away folds it in every pane at once", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    expect(screen.getAllByLabelText("Hide the activity rail")).toHaveLength(2);
    fireEvent.click(screen.getAllByLabelText("Hide the activity rail")[0]);
    // Chrome that is present on one pane and absent on its neighbour is
    // worse than either state.
    expect(document.querySelectorAll("[data-pane-activities]")).toHaveLength(0);
  });

  it("right-clicking a pane offers the activities, folded or not", () => {
    useSessions.setState({ activeActivity: { a: "monitor" } });
    render(<PaneLayout />);
    // Monitor has no context menu of its own, so the pane's own is the
    // one that answers — and it must switch, not merely offer to unfold.
    fireEvent.contextMenu(document.querySelector('[data-pane-id="a"]')!);
    fireEvent.click(screen.getByText("Files (Ctrl+2)"));
    expect(useSessions.getState().activeActivity["a"]).toBe("files");
  });

  it("the pane menu brings a folded rail back", () => {
    usePaneRail.setState({ collapsed: true });
    render(<PaneLayout />);
    fireEvent.contextMenu(document.querySelector('[data-pane-id="a"]')!);
    fireEvent.click(screen.getByText(/Show the activity rail/));
    expect(usePaneRail.getState().collapsed).toBe(false);
    expect(screen.getByLabelText("Files")).toBeInTheDocument();
  });

  it("a view with its own menu keeps it — the pane does not open a second", () => {
    render(<PaneLayout />);
    const pane = document.querySelector('[data-pane-id="a"]')!;
    // What the terminal and the file listing do: handle it themselves,
    // which marks the event before it reaches the pane.
    const inner = pane.querySelector('[data-surface="a"]')!;
    inner.addEventListener("contextmenu", (e) => e.preventDefault());
    fireEvent.contextMenu(inner);
    expect(screen.queryByText(/Switch to/)).toBeNull();
  });

  it("the header row still carries identity, drag and pop only", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    const header = screen.getByText("db01").parentElement!;
    expect(header.querySelectorAll('[aria-label="Files"]')).toHaveLength(0);
    expect(header.querySelector("[data-pane-pop]")).not.toBeNull();
  });

  it("switches one pane's activity without touching its neighbour", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    const paneA = document.querySelector('[data-pane-id="a"]')!;
    fireEvent.click(paneA.querySelectorAll('[aria-label="Files"]')[0] as HTMLElement);
    expect(useSessions.getState().activeActivity["a"]).toBe("files");
    expect(useSessions.getState().activeActivity["b"]).toBeUndefined();
    // Clicking a pane's switcher also focuses it.
    expect(useSessions.getState().activeId).toBe("a");
  });

  it("offers only a terminal for a local session, even split", () => {
    useSessions.setState({
      sessions: [
        { id: "L", label: "Local", kind: "local", host_id: null, state: "active" } as ConnectionInfo,
        session("a", "ubuntu"),
      ],
      activeId: "L",
      layout: tree.splitPane(tree.leaf("L"), "L", "right", "a"),
    });
    render(<PaneLayout />);
    const paneL = document.querySelector('[data-pane-id="L"]')!;
    // A local shell has no SSH subsystems, so its pane gets no switcher.
    expect(paneL.querySelectorAll('[aria-label="Files"]')).toHaveLength(0);
    expect(paneL.querySelectorAll('[aria-label="Monitor"]')).toHaveLength(0);
    // Its SSH neighbour still has one.
    expect(document.querySelector('[data-pane-id="a"]')!
      .querySelectorAll('[aria-label="Files"]')).toHaveLength(1);
  });

  it("numbers each pane so its tab can be told apart", () => {
    useSessions.setState({
      layout: tree.splitPane(tree.splitPane(tree.leaf("a"), "a", "right", "b"), "b", "right", "c"),
    });
    render(<PaneLayout />);
    // Visual order, left to right: the number a pane wears is the one its
    // tab wears in the strip.
    const headers = [...document.querySelectorAll("[data-pane-id]")]
      .map((p) => p.textContent ?? "");
    expect(headers[0].startsWith("1")).toBe(true);
    expect(headers[1].startsWith("2")).toBe(true);
    expect(headers[2].startsWith("3")).toBe(true);
  });

  it("renders one box per pane, with headers, once split", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    const panes = document.querySelectorAll("[data-pane-id]");
    expect(panes).toHaveLength(2);
    expect([...panes].map((p) => p.getAttribute("data-pane-id"))).toEqual(["a", "b"]);
    expect(screen.getAllByTitle("Remove from layout")).toHaveLength(2);
  });

  it("clicking a pane focuses it, which is what activeId means", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    const paneB = document.querySelector('[data-pane-id="b"]')!;
    fireEvent.pointerDown(paneB);
    expect(useSessions.getState().activeId).toBe("b");
  });

  it("removing a pane from the layout leaves the session open", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    fireEvent.click(screen.getByLabelText("Remove from layout: db01"));
    // Back to a single pane — and b is still a session, just not on screen.
    expect(useSessions.getState().layout).toBeNull();
    expect(useSessions.getState().sessions.map((s) => s.id)).toContain("b");
    expect(useSessions.getState().activeId).toBe("a");
  });

  it("keeps one host node per session and moves it between panes", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    const { rerender } = render(<PaneLayout />);
    const hostA = document.querySelector('[data-surface="a"]');
    expect(hostA).not.toBeNull();

    // Swap the two panes: the surface must be the very same element
    // afterwards, or an xterm would have been disposed and recreated.
    act(() => { useSessions.getState().swapPanes("a", "b"); });
    rerender(<PaneLayout />);
    expect(document.querySelector('[data-surface="a"]')).toBe(hostA);
    expect(document.querySelectorAll('[data-surface="a"]')).toHaveLength(1);
  });

  it("closing the second tab hands the pane back to the first, surface attached", () => {
    // The user-reported blank: open A, open B, close B — A's pane came
    // back white. The surface host must be attached inside A's pane
    // slot, not left in the hidden park.
    useSessions.setState({ sessions: [session("a", "ubuntu")], activeId: "a", layout: null });
    render(<PaneLayout />);
    expect(document.querySelector('[data-pane-id="a"] [data-surface="a"]')).not.toBeNull();

    act(() => {
      useSessions.getState().addSession(session("b", "db01"));
    });
    expect(document.querySelector('[data-pane-id="b"] [data-surface="b"]')).not.toBeNull();

    act(() => {
      useSessions.getState().removeSession("b");
    });
    expect(useSessions.getState().activeId).toBe("a");
    const surfaceA = document.querySelector('[data-surface="a"]');
    expect(surfaceA).not.toBeNull();
    expect(document.querySelector('[data-pane-id="a"] [data-surface="a"]')).not.toBeNull();
    // The dead session's host div must leave the DOM entirely — left in
    // the slot, its full-height corpse sat on top of A and the pane
    // showed white.
    expect(document.querySelector('[data-surface="b"]')).toBeNull();
  });

  it("a pane header press arms a drag without moving anything yet", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    const header = screen.getByText("db01");
    fireEvent.pointerDown(header, { clientX: 100, clientY: 10 });
    const drag = usePaneDrag.getState();
    expect(drag.sessionId).toBe("b");
    // Still armed, so a plain click stays a click.
    expect(drag.armed).toBe(true);
    expect(useSessions.getState().layout).not.toBeNull();
  });
});
