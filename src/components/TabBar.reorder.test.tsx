import { render, cleanup, act, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TabBar, type Tab } from "./TabBar";
import { useSessions } from "../state/sessions";
import { usePaneDrag } from "../state/paneDrag";
import type { ConnectionInfo } from "../types/connection";

vi.mock("../ipc/settings", () => ({
  loadSettings: vi.fn().mockResolvedValue(null),
  saveSettings: vi.fn().mockResolvedValue(undefined),
}));

const session = (id: string, label: string): ConnectionInfo =>
  ({ id, label, kind: "ssh", host_id: "h1", state: "active" } as ConnectionInfo);

const order = () => useSessions.getState().sessions.map((s) => s.id);

const tabsFor = (ids: string[]): Tab[] =>
  ids.map((id) => ({ id, title: id, state: "active", kind: "ssh", hostId: "h1" }));

function renderStrip() {
  const ids = order();
  return render(
    <TabBar tabs={tabsFor(ids)} activeTabId={ids[0]} onSelect={() => {}} onClose={() => {}} />,
  );
}

/** jsdom gives pointer events no coordinates and every element a
 *  zero-sized box, so the two things the handler actually reads — where
 *  the pointer is, and what is under it — have to be supplied. */
function pointerMoveAt(x: number, y: number) {
  const ev = new Event("pointermove", { bubbles: true }) as Event & { clientX: number; clientY: number };
  ev.clientX = x;
  ev.clientY = y;
  window.dispatchEvent(ev);
}

function stripSpans(top: number, bottom: number) {
  const strip = document.querySelector('[role="tablist"]') as HTMLElement;
  strip.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 500 }) as DOMRect;
}

function over(targetId: string | null) {
  const el = targetId ? document.querySelector(`[data-tab-id="${targetId}"]`) : null;
  document.elementFromPoint = () => el as Element;
}

beforeEach(() => {
  useSessions.setState({
    sessions: [session("a", "a"), session("b", "b"), session("c", "c")],
    activeId: "a",
    layout: null,
    activeActivity: {},
  });
  usePaneDrag.getState().end();
});
afterEach(cleanup);

/** jsdom's pointer events carry no coordinates, so arming through a
 *  real pointerdown would leave the drag origin undefined and the
 *  threshold check permanently false. The pointerdown-to-arm wiring is
 *  covered in PaneLayout's suite; what matters here is what the strip
 *  does once a drag is actually under way. */
function startDrag(id: string) {
  act(() => {
    usePaneDrag.getState().arm(id, 20, 15);
    usePaneDrag.getState().move(60, 15);
  });
}

function pointerUp(x: number, y: number) {
  const ev = new Event("pointerup", { bubbles: true }) as Event & { clientX: number; clientY: number };
  ev.clientX = x;
  ev.clientY = y;
  window.dispatchEvent(ev);
}

describe("dragging a tab along the strip", () => {
  it("commits the new order once, when the press is released", async () => {
    renderStrip();
    startDrag("a");
    stripSpans(0, 30);
    over("c");
    pointerMoveAt(120, 15);
    // Nothing yet: reordering live teleports every tab under a moving
    // finger, the dragged one included.
    expect(order()).toEqual(["a", "b", "c"]);

    pointerUp(120, 15);
    await waitFor(() => expect(order()).toEqual(["b", "c", "a"]));
  });

  it("a press that barely moves stays a click", async () => {
    renderStrip();
    startDrag("a");
    stripSpans(0, 30);
    over("c");
    // Six pixels of shake is a click with a shaky hand, not a drag.
    pointerMoveAt(26, 15);
    const tab = document.querySelector('[data-tab-id="a"]') as HTMLElement;
    expect(tab.hasAttribute("data-tab-lifted")).toBe(false);
    expect(tab.style.transform).toBe("");

    pointerUp(26, 15);
    await new Promise((r) => setTimeout(r, 220));
    expect(order()).toEqual(["a", "b", "c"]);
  });

  it("lifts the tab it is carrying, and puts it down again", async () => {
    renderStrip();
    startDrag("a");
    stripSpans(0, 30);
    over("c");
    pointerMoveAt(120, 15);
    const tab = document.querySelector('[data-tab-id="a"]') as HTMLElement;
    expect(tab.getAttribute("data-tab-lifted")).toBe("true");
    expect(tab.style.boxShadow).not.toBe("");

    pointerUp(120, 15);
    // Whatever the drag did to the element has to come off, or the tab
    // keeps a shadow it never earned.
    await waitFor(() => expect(tab.hasAttribute("data-tab-lifted")).toBe(false));
    expect(tab.style.boxShadow).toBe("");
    expect(tab.style.transform).toBe("");
  });

  it("hands the gesture over once it leaves the strip", () => {
    renderStrip();
    startDrag("a");
    stripSpans(0, 30);
    // Over a tab, but well below the strip — down in the pane area,
    // where the gesture belongs to the pane drag instead.
    over("c");
    pointerMoveAt(120, 400);
    pointerUp(120, 400);
    expect(order()).toEqual(["a", "b", "c"]);
  });
});

describe("reorderSession", () => {
  it("pushes the rest along rather than swapping two", () => {
    useSessions.getState().reorderSession("a", "c");
    expect(order()).toEqual(["b", "c", "a"]);
  });

  it("works backwards too", () => {
    useSessions.getState().reorderSession("c", "a");
    expect(order()).toEqual(["c", "a", "b"]);
  });

  it("a tab dropped on itself changes nothing", () => {
    useSessions.getState().reorderSession("b", "b");
    expect(order()).toEqual(["a", "b", "c"]);
  });

  it("ignores an id that is not in the strip", () => {
    useSessions.getState().reorderSession("a", "gone");
    expect(order()).toEqual(["a", "b", "c"]);
  });
});
