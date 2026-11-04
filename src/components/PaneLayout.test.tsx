import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PaneLayout } from "./PaneLayout";
import { useSessions } from "../state/sessions";
import { usePaneDrag } from "../state/paneDrag";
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
  });
  afterEach(cleanup);

  it("gives even a lone pane its header row, with the switcher in it", () => {
    render(<PaneLayout />);
    expect(document.querySelectorAll("[data-pane-id]")).toHaveLength(1);
    // One pane has nothing to be told apart from and nowhere to pop to,
    // so no badge and no pop button — but it still says which host it is
    // and still offers the switcher.
    expect(screen.queryByTitle("Remove from layout")).toBeNull();
    expect(screen.getByText("ubuntu")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Files"));
    expect(useSessions.getState().activeActivity["a"]).toBe("files");
  });

  it("keeps the switcher in the same row whatever the pane is showing", () => {
    useSessions.setState({ activeActivity: { a: "files" } });
    render(<PaneLayout />);
    // The whole point of moving it into the pane header: leaving the
    // terminal must not move it, so the way back is where it always was.
    expect(screen.getByLabelText("Terminal")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Terminal"));
    expect(useSessions.getState().activeActivity["a"]).toBe("terminal");
  });

  it("the header row carries identity on the left and the switcher on the right", () => {
    useSessions.setState({ layout: tree.splitPane(tree.leaf("a"), "a", "right", "b") });
    render(<PaneLayout />);
    const header = screen.getByText("db01").parentElement!;
    expect(header.querySelectorAll('[aria-label="Files"]')).toHaveLength(1);
    expect(header.querySelector("[data-pane-pop]")).not.toBeNull();
    // Identity first, choice second — the switcher comes after the label
    // in document order, which is what puts it at the right end.
    const order = [...header.querySelectorAll('span, [data-pane-activities]')];
    expect(order.indexOf(screen.getByText("db01")))
      .toBeLessThan(order.indexOf(header.querySelector("[data-pane-activities]")!));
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
