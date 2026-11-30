import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TabBar, type Tab } from "./TabBar";
import { PaneLayout } from "./PaneLayout";
import { useSessions } from "../state/sessions";
import { usePaneDrag } from "../state/paneDrag";
import type { ConnectionInfo } from "../types/connection";

vi.mock("../ipc/settings", () => ({
  loadSettings: vi.fn().mockResolvedValue(null),
  saveSettings: vi.fn().mockResolvedValue(undefined),
}));

const session = (id: string, label: string, state: "active" | "closed"): ConnectionInfo =>
  ({ id, label, kind: "ssh", host_id: "h1", state } as ConnectionInfo);

const TABS: Tab[] = [
  { id: "dead", title: "192.168.3.250", state: "closed", kind: "ssh", hostId: "h1" },
  { id: "live", title: "Rocky", state: "active", kind: "ssh", hostId: "h1" },
];

/** The wiring App uses: a tab click is setActive, nothing more. */
function Harness() {
  const activeId = useSessions((s) => s.activeId);
  return (
    <>
      <TabBar
        tabs={TABS}
        activeTabId={activeId}
        onSelect={(id) => useSessions.getState().setActive(id)}
        onClose={() => {}}
      />
      <PaneLayout />
    </>
  );
}

beforeEach(() => {
  useSessions.setState({
    sessions: [session("dead", "192.168.3.250", "closed"), session("live", "Rocky", "active")],
    activeId: "live",
    layout: null,
    activeActivity: {},
  });
  usePaneDrag.getState().end();
});
afterEach(cleanup);

describe("clicking a dead tab", () => {
  it("takes clicks at all — a dead tab is the one with a Reconnect button behind it", () => {
    render(<Harness />);
    const tab = screen.getByText("192.168.3.250").closest('[role="tab"]') as HTMLElement;
    // Regression: the fade meant for a tab about to be dropped also set
    // pointer-events: none, which never lifted for a saved host whose
    // reconnect had given up. Unclickable, uncloseable, no context menu.
    expect(tab.style.pointerEvents).not.toBe("none");
  });

  it("can still be closed", () => {
    const closed: string[] = [];
    render(
      <>
        <TabBar tabs={TABS} activeTabId="live" onSelect={() => {}} onClose={(id) => closed.push(id)} />
      </>,
    );
    const tab = screen.getByText("192.168.3.250").closest('[role="tab"]') as HTMLElement;
    fireEvent.click(tab.querySelector("[data-tab-close]") as HTMLElement);
    expect(closed).toEqual(["dead"]);
  });

  it("still offers its context menu", () => {
    render(<Harness />);
    fireEvent.contextMenu(screen.getByText("192.168.3.250"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("focuses the closed session", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("192.168.3.250"));
    expect(useSessions.getState().activeId).toBe("dead");
  });

  it("puts the closed session's surface in the pane", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("192.168.3.250"));
    expect(document.querySelector('[data-pane-id="dead"]')).not.toBeNull();
  });

  it("still focuses it after a press that wobbled a few pixels", () => {
    // A real click is never perfectly still: pointerdown arms a pane drag,
    // and a press that travels past the threshold becomes one.
    render(<Harness />);
    const tab = screen.getByText("192.168.3.250");
    fireEvent.pointerDown(tab, { clientX: 100, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 108, clientY: 12 });
    fireEvent.pointerUp(window, { clientX: 108, clientY: 12 });
    fireEvent.click(tab);
    expect(useSessions.getState().activeId).toBe("dead");
  });
});
