import { Plus, ChevronLeft, ChevronRight, List, TerminalSquare, Plug } from "lucide-react";
import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { HostContextMenu, type MenuItem } from "./HostContextMenu";
import { useHostsStore } from "../state/hosts";
import { usePaneDrag } from "../state/paneDrag";
import { useSessions } from "../state/sessions";
import { paneIds } from "../state/paneTree";
import { PaneBadge, activityMenuItems } from "./paneChrome";
import type { HostInfo } from "../types/host";
import { useT } from "../i18n";

export type Tab = {
  id: string;
  title: string;
  state?: "active" | "closed";
  /** A reconnect is in flight for this session — it is closed, but on its
   *  way back. Without this the tab stays greyed out through the whole
   *  redial and nothing acknowledges the click that started it. */
  reconnecting?: boolean;
  kind?: "ssh" | "local" | "serial";
  /** Saved-host id, when the session came from one. Lets the context menu
   *  offer "duplicate" and "copy address" without asking the parent. */
  hostId?: string | null;
};

interface Props {
  tabs: Tab[];
  activeTabId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseTabs?: (ids: string[]) => void;
  onNewConnection?: () => void;
  onConnectHost?: (host: HostInfo, forceNew?: boolean) => void;
  onNewLocalTerminal?: () => void;
  /** Rename a tab in place. Absent → the menu item is not offered. */
  onRename?: (id: string, title: string) => void;
}

// v0.16: no hard cap — the quick-connect list scrolls internally so a
// user with 100 saved hosts can reach any of them via the + menu.
// The popover header ("New local terminal") and footer ("New SSH
// connection…") stay pinned; only the middle list scrolls.
const QUICK_CONNECT_MAX_HEIGHT = 320;

/** Gap between tabs, in px — must match the strip's own `gap`. A
 *  neighbour making room travels the dragged tab's width plus this. */
const TAB_GAP = 2;
/** Long enough to read as movement, short enough that a strip switched
 *  a hundred times a day never feels like it is waiting on you. */
const SHIFT_MS = 180;
/** Out, with no overshoot: a terminal's chrome should not bounce. */
const EASE = "cubic-bezier(.33, 1, .42, 1)";
/** The sliding selection behind the active tab. */
const SLIDE_MS = 220;
/** Sideways travel before a press on a tab becomes a reorder.
 *
 *  Deliberately above the pane drag's own 4px: that threshold only has
 *  to decide "is this a gesture at all", while this one decides whether
 *  a tab leaves the row. A click with a shaky hand crosses four pixels
 *  easily, and a tab that lifts and drops back on every click would be
 *  worse than no animation. Vertical travel does not count — moving
 *  down is the pane drag's business. */
const REORDER_THRESHOLD = 10;

/** What a drag is holding: measured once, when it enters the strip. */
interface Grip {
  tabs: HTMLElement[];
  rects: DOMRect[];
  from: number;
  to: number;
  startX: number;
  step: number;
}

export function TabBar({
  tabs, activeTabId, onSelect, onClose, onCloseTabs, onNewConnection, onConnectHost, onNewLocalTerminal,
  onRename,
}: Props) {
  const t = useT();
  const savedHosts = useHostsStore((s) => s.hosts);
  // Which sessions are on screen right now. With a split up, several tabs
  // are visible at once and only one of them has the focus, so the strip
  // has three states to tell apart rather than two.
  const layout = useSessions((s) => s.layout);
  // Visual order of the panes, so a tab can wear the same number as the
  // pane it is showing in. Empty when nothing is split — one pane needs
  // no marker to be found.
  const paneOrder = useMemo(() => (layout ? paneIds(layout) : []), [layout]);
  const shownIds = useMemo(
    () => new Set(layout ? paneOrder : activeTabId ? [activeTabId] : []),
    [layout, paneOrder, activeTabId],
  );
  const stripRef = useRef<HTMLDivElement | null>(null);
  const sliderRef = useRef<HTMLSpanElement | null>(null);
  /** The first placement jumps: there is nowhere for it to come from. */
  const sliderPlaced = useRef(false);
  // The press armed on a tab; shared with the pane drag so one gesture
  // can start as a reorder and end as a pane move.
  const dragSessionId = usePaneDrag((s) => s.sessionId);
  const activeRef = useRef<HTMLDivElement | null>(null);
  const listBtnRef = useRef<HTMLButtonElement | null>(null);
  const listPopRef = useRef<HTMLDivElement | null>(null);
  const plusBtnRef = useRef<HTMLButtonElement | null>(null);
  const plusPopRef = useRef<HTMLDivElement | null>(null);

  // Which end can still scroll. Both false → no overflow, hide all controls.
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const [listOpen, setListOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  // Which tab is being renamed, and the draft text. Committed on Enter or
  // blur, abandoned on Escape.
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);

  // Recompute overflow state on scroll, resize, or tabs change. Runs on
  // ResizeObserver ticks so the Titlebar chrome adjusts as the window
  // grows/shrinks without waiting for the next scroll event.
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setOverflow({ left, right });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, [tabs]);

  // Keep the selected tab visible when the user cycles to a tab that
  // scrolled off. inline: "nearest" avoids jumpy re-centring on every
  // click; only tabs that are actually clipped get scrolled into view.
  // JSDom lacks scrollIntoView, so guard with a runtime check.
  useEffect(() => {
    const el = activeRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [activeTabId]);

  // Close the list dropdown on outside click / Escape.
  useEffect(() => {
    if (!listOpen) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listBtnRef.current?.contains(t) && !listPopRef.current?.contains(t)) {
        setListOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => e.key === "Escape" && setListOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onEsc);
    };
  }, [listOpen]);

  // Same outside-click / Escape handling for the + button's popover.
  useEffect(() => {
    if (!plusOpen) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!plusBtnRef.current?.contains(t) && !plusPopRef.current?.contains(t)) {
        setPlusOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => e.key === "Escape" && setPlusOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onEsc);
    };
  }, [plusOpen]);

  const hasOverflow = overflow.left || overflow.right;

  function scrollByPx(delta: number) {
    stripRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  }

  function closeMany(ids: string[]) {
    if (ids.length === 0) return;
    if (onCloseTabs) onCloseTabs(ids);
    else ids.forEach((id) => onClose(id));
  }

  /** Reopen this tab's target: a second session to the same saved host,
   *  or a second local terminal. Returns null when neither applies (an
   *  ad-hoc connection with no saved host behind it). */
  function duplicateAction(tab: Tab): (() => void) | null {
    if (tab.kind === "local") {
      return onNewLocalTerminal ? () => onNewLocalTerminal() : null;
    }
    // A serial port is exclusive — a second session on it can't open.
    if (tab.kind === "serial") return null;
    const host = savedHosts.find((h) => h.id === tab.hostId);
    if (!host || !onConnectHost) return null;
    return () => onConnectHost(host, true);
  }

  function addressOf(tab: Tab): string | null {
    const host = savedHosts.find((h) => h.id === tab.hostId);
    if (!host) return null;
    return host.username ? `${host.username}@${host.host}` : host.host;
  }

  function buildCtxItems(id: string): MenuItem[] {
    const idx = tabs.findIndex((tab) => tab.id === id);
    const target = tabs[idx];
    if (!target) return [];
    const leftIds = idx > 0 ? tabs.slice(0, idx).map((tab) => tab.id) : [];
    const rightIds = idx >= 0 ? tabs.slice(idx + 1).map((tab) => tab.id) : [];
    const otherIds = tabs.filter((tab) => tab.id !== id).map((tab) => tab.id);
    const items: MenuItem[] = [];

    const duplicate = duplicateAction(target);
    if (duplicate) items.push({ label: t("Duplicate host"), onClick: duplicate });

    const address = addressOf(target);
    if (onRename || address) items.push({ kind: "separator" });
    if (onRename) {
      items.push({
        label: t("Rename tab…"),
        onClick: () => setRenaming({ id, draft: target.title }),
      });
    }
    if (address) {
      items.push({
        label: t("Copy address"),
        onClick: () => void navigator.clipboard.writeText(address),
      });
    }

    items.push(...activityMenuItems(id, t));

    items.push({ kind: "separator" });
    items.push({ label: t("Close"), onClick: () => onClose(id) });
    if (otherIds.length > 0) {
      items.push({ label: `${t("Close other")} ${otherIds.length}`, onClick: () => closeMany(otherIds) });
    }
    if (leftIds.length > 0) items.push({ label: `${t("Close")} ${leftIds.length} ${t("to the left")}`, onClick: () => closeMany(leftIds) });
    if (rightIds.length > 0) items.push({ label: `${t("Close")} ${rightIds.length} ${t("to the right")}`, onClick: () => closeMany(rightIds) });
    items.push({ label: t("Close all"), onClick: () => closeMany(tabs.map((tab) => tab.id)), variant: "danger" });
    return items;
  }

  // Dragging a tab sideways reorders the strip; dragging it down into
  // the main area is the pane drag that was already there. The two share
  // one armed press (see usePaneDrag), and the hand-off is simply where
  // the pointer is: inside the strip we reorder and leave `target` null,
  // so PaneLayout's drop handler has nothing to act on.
  //
  // Nothing is committed to the store until the press is released. The
  // tabs are moved with transforms instead, because reordering live
  // teleports every tab under a moving finger — including the one being
  // dragged, which then no longer follows it.
  useEffect(() => {
    if (!dragSessionId) return;
    const dragged = dragSessionId;
    const strip = stripRef.current;
    if (!strip) return;

    const el = (id: string) => strip.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`);
    let grip: Grip | null = null;
    // Where the press started, from the drag that armed it — the first
    // pointermove is already a few pixels along.
    const pressX = usePaneDrag.getState().origin.x;

    function clear() {
      for (const t of strip!.querySelectorAll<HTMLElement>("[data-tab-id]")) {
        t.style.transition = "";
        t.style.transform = "";
        t.style.boxShadow = "";
        t.style.zIndex = "";
        t.style.cursor = "";
        t.removeAttribute("data-tab-lifted");
      }
    }

    function onMove(e: PointerEvent) {
      // Still a press, not yet a drag — PaneLayout clears `armed` once
      // the pointer has travelled far enough to mean it.
      if (usePaneDrag.getState().armed) return;
      const box = strip!.getBoundingClientRect();
      if (e.clientY < box.top || e.clientY > box.bottom) {
        // Gone down into the panes: this is the pane drag now, and the
        // strip must not be left mid-gesture.
        if (grip) { clear(); grip = null; }
        return;
      }
      const me = el(dragged);
      if (!me) return;
      if (!grip) {
        // A press that has not travelled sideways is a click, and must
        // stay one: no lift, no shuffle, nothing to undo.
        if (Math.abs(e.clientX - pressX) < REORDER_THRESHOLD) return;
        // Measure once, at the moment the drag enters the strip. The
        // live layout is mid-animation from here on and reading it
        // would make the target oscillate around each boundary.
        const tabs = [...strip!.querySelectorAll<HTMLElement>("[data-tab-id]")];
        const rects = tabs.map((t) => t.getBoundingClientRect());
        const from = tabs.indexOf(me);
        if (from < 0) return;
        grip = {
          tabs, rects, from, to: from, startX: e.clientX,
          // What a neighbour has to travel to swap with this tab: its
          // width plus the gap it leaves behind. Tab widths differ, so
          // a fixed step would leave holes or overlaps.
          step: rects[from].width + TAB_GAP,
        };
        // Picked up: a shadow and a hair of scale say the tab has left
        // the row, which is what makes the gap behind it read as a gap
        // rather than a glitch.
        me.setAttribute("data-tab-lifted", "true");
        me.style.transition = "none";
        me.style.boxShadow = "0 6px 18px rgba(15, 23, 42, 0.18)";
        me.style.zIndex = "9";
        me.style.cursor = "grabbing";
      }
      me.style.transform = `translateX(${e.clientX - grip.startX}px) scale(1.02)`;

      const centre = (i: number) => grip!.rects[i].left + grip!.rects[i].width / 2;
      let to = grip.from;
      while (to > 0 && e.clientX < centre(to - 1)) to--;
      while (to < grip.tabs.length - 1 && e.clientX > centre(to + 1)) to++;
      if (to === grip.to) return;
      grip.to = to;
      grip.tabs.forEach((t, i) => {
        if (t === me) return;
        const shift = i > grip!.from && i <= to ? -grip!.step
          : i < grip!.from && i >= to ? grip!.step
          : 0;
        t.style.transition = `transform ${SHIFT_MS}ms ${EASE}`;
        t.style.transform = shift ? `translateX(${shift}px)` : "";
      });
    }

    function onUp() {
      if (!grip) return;
      const g = grip; grip = null;
      const me = el(dragged);
      const target = g.tabs[g.to]?.dataset.tabId;
      const commit = () => {
        // Clear first, then reorder: by now every tab is already drawn
        // where the new order puts it, so dropping the transforms in
        // the same breath as the commit shows no jump.
        clear();
        if (target && target !== dragged) useSessions.getState().reorderSession(dragged, target);
      };
      if (!me || g.to === g.from) { commit(); return; }
      // Land in the slot, then commit on the far side of the animation.
      me.style.transition = `transform ${SHIFT_MS}ms ${EASE}`;
      me.style.transform = `translateX(${(g.to - g.from) * g.step}px)`;
      window.setTimeout(commit, SHIFT_MS + 10);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (grip) clear();
    };
  }, [dragSessionId]);

  // Put the selection under the active tab. offsetLeft rather than a
  // bounding rect: the strip scrolls, and offsets are measured against
  // its content, so a scrolled strip needs no correction.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const slider = sliderRef.current;
    if (!strip || !slider) return;
    const tab = activeTabId
      ? strip.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeTabId)}"]`)
      : null;
    if (!tab) {
      slider.style.opacity = "0";
      sliderPlaced.current = false;
      return;
    }
    const jump = !sliderPlaced.current;
    sliderPlaced.current = true;
    if (jump) slider.style.transition = "none";
    slider.style.width = `${tab.offsetWidth}px`;
    slider.style.transform = `translateX(${tab.offsetLeft}px)`;
    slider.style.opacity = "1";
    if (jump) {
      // Restore the transition only once the jump has been painted,
      // or it animates from wherever the slider happened to be.
      requestAnimationFrame(() => { slider.style.transition = ""; });
    }
  });

  function commitRename() {
    if (!renaming) return;
    const trimmed = renaming.draft.trim();
    const original = tabs.find((tab) => tab.id === renaming.id);
    if (onRename && trimmed && original && trimmed !== original.title) {
      onRename(renaming.id, trimmed);
    }
    setRenaming(null);
  }

  return (
    <div style={{
      // Outer flex row — sits inside Titlebar's `flex: 1, minWidth: 0`
      // wrapper. `flex: 1, minWidth: 0` on THIS div matters too: without
      // it the outer TabBar defaults to `flex: 0 1 auto` and only grows
      // to fit its content, leaving a gap between the strip and the
      // window controls that isn't inside any drag-region (v0.5.5 fix).
      // The strip flex-grows within this row; the overflow-chrome
      // cluster ({‹ › ≡}) sits at the RIGHT end of the strip, sharing
      // one border-left divider so it reads as a single control group
      // rather than three loose buttons scattered across the titlebar.
      flex: 1, minWidth: 0,
      display: "flex", alignItems: "stretch", height: "100%",
      position: "relative",
    }}>
      <div
        ref={stripRef}
        role="tablist"
        // Empty strip area is a window drag surface — WebView2's default
        // drag detection lets clicks pass through to interactive
        // descendants (tabs are role="tab" with onClick, the + button is
        // a real <button>), so tab interaction still works; only the
        // gap-space between them and the empty strip when tabs=0 acts as
        // drag. Onus of "don't start a drag on THIS element" is on any
        // future child that needs a plain non-button click handler.
        data-tauri-drag-region
        // Vertical mouse-wheel is translated to horizontal scroll — the
        // native scrollbar is hidden (see className below + reset.css) so
        // the wheel is the primary scroll input. deltaX is honoured too
        // for horizontal trackpad gestures.
        onWheel={(e) => {
          if (!stripRef.current) return;
          const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
          if (delta === 0) return;
          stripRef.current.scrollLeft += delta;
        }}
        className="shellx-tabstrip"
        style={{
          // Height stretches to the parent Titlebar (32px); tabs align to
          // fill the full height so their active-pill background reaches
          // the Titlebar's bottom border, giving the "attached tab" look
          // without a redundant borderBottom of our own (Titlebar already
          // draws that line).
          flex: 1, minWidth: 0, height: "100%", background: "transparent",
          display: "flex", alignItems: "stretch",
          padding: "0 6px", gap: TAB_GAP,
          // Containing block for the sliding selection. An absolutely
          // positioned child of a scroll container scrolls with its
          // content, so the slider stays under its tab.
          position: "relative",
          overflowX: "auto", overflowY: "hidden",
          // Hide the native scrollbar so it doesn't consume vertical
          // space inside the 32px titlebar (squished tab pills otherwise
          // clipped upward — v0.5.3 hotfix). Wheel-scroll above replaces
          // the scrollbar for input; layout stays clean.
          scrollbarWidth: "none",
        }}
      >
        {/* The selection, as one piece that moves. It used to be the
            active tab's own background, which meant switching tabs was
            one rectangle blinking out and another blinking in — nothing
            connected the two. */}
        <span
          ref={sliderRef}
          aria-hidden
          style={{
            position: "absolute", top: 0, bottom: 0, left: 0, width: 0,
            borderRadius: "5px 5px 0 0", background: "var(--border)",
            pointerEvents: "none", zIndex: 0,
            transition: `transform ${SLIDE_MS}ms ${EASE}, width ${SLIDE_MS}ms ${EASE}, opacity 120ms linear`,
            opacity: 0,
          }}
        />
        {tabs.map((t) => {
          const focused = t.id === activeTabId;
          const onScreen = shownIds.has(t.id);
          const connecting = t.state === "closed" && !!t.reconnecting;
          // Only a session with nothing in flight reads as gone.
          const dead = t.state === "closed" && !connecting;
          return (
          <div key={t.id} role="tab" aria-selected={focused}
            data-tab-id={t.id}
            data-shown={onScreen ? "true" : undefined}
            ref={t.id === activeTabId ? activeRef : undefined}
            title={t.title}
            onClick={() => onSelect(t.id)}
            onPointerDown={(e) => {
              // Arms a pane drag; a press that never travels 4px stays a
              // plain click and onClick still selects the tab.
              if ((e.target as HTMLElement).closest("[data-tab-close]")) return;
              if (renaming) return;
              usePaneDrag.getState().arm(t.id, e.clientX, e.clientY);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setCtxMenu({ x: e.clientX, y: e.clientY, id: t.id });
            }}
            style={{
              padding: "6px 12px", borderRadius: "5px 5px 0 0", fontSize: "var(--font-ui-size)",
              // Three states, told apart by ground and edge rather than an
              // accent bar: the focused tab is a filled card with a
              // hairline lip, a tab that's on screen in another pane is
              // filled but edgeless, and everything else is bare. In light
              // themes panel-2 alone is within a hair of the titlebar's
              // panel-1, which is why the fill has to come from --border.
              position: "relative", zIndex: 1,
              // The focused tab's fill is the slider behind it now; the
              // inset hairline went with it, because an edge that slides
              // smears. A tab on screen in another pane keeps its own.
              background: focused ? "transparent" : onScreen ? "var(--panel-2)" : "transparent",
              boxShadow: "none",
              color: focused ? "var(--text-1)" : onScreen ? "var(--text-2)" : "var(--text-3)",
              fontWeight: focused ? 500 : 400,
              display: "flex", alignItems: "center", gap: 8,
              cursor: "pointer", flexShrink: 0,
              whiteSpace: "nowrap", userSelect: "none",
              opacity: dead ? 0.4 : 1,
              filter: dead ? "grayscale(0.6)" : "none",
              transition: "opacity 300ms, filter 300ms",
              // The fade was written for a tab on its way out — a session
              // with nothing to reconnect to is dropped 300ms later — and
              // it used to stop taking clicks for that stretch. But a
              // saved host whose auto-reconnect has given up keeps its
              // tab indefinitely, so that made the one tab with a
              // Reconnect button behind it the one tab you could not
              // click, close or right-click. A click during the fade is
              // harmless; the session is leaving either way.
            }}>
            {onScreen && paneOrder.length > 1 && (
              <PaneBadge position={paneOrder.indexOf(t.id) + 1} focused={focused} />
            )}
            <span style={{
              width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
              // Green = live session, regardless of kind (ssh / local);
              // accent + pulse = redialling; grey = closed. Connection
              // state reads at a glance.
              background: connecting ? "var(--accent)"
                : t.state === "closed" ? "var(--text-3)" : "var(--success)",
              opacity: dead ? 0.4 : 1,
              animation: connecting ? "hostrow-pulse 900ms ease-in-out infinite" : undefined,
            }} />
            {/* Cap tab width so one long host label can't monopolize the
                strip; full name lives in the tooltip. The × never shrinks.
                150px ≈ the text width of a HOSTS drawer row, so tab and
                sidebar truncate a long label at the same point. */}
            {renaming && renaming.id === t.id ? (
              <input
                autoFocus
                value={renaming.draft}
                aria-label="rename tab"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRenaming({ id: t.id, draft: e.target.value })}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") setRenaming(null);
                }}
                style={{
                  width: 130, background: "var(--panel-1)", color: "var(--text-1)",
                  border: "1px solid var(--accent)", borderRadius: 4,
                  fontSize: "var(--font-ui-size)", padding: "1px 5px",
                  fontFamily: "inherit",
                }}
              />
            ) : (
              <span style={{ maxWidth: 150, overflow: "hidden", textOverflow: "ellipsis" }}>
                {t.title}
              </span>
            )}
            <span
              data-tab-close
              onClick={(e) => { e.stopPropagation(); onClose(t.id); }}
              aria-label={`close ${t.title}`}
              style={{ opacity: focused ? 0.85 : 0.6, fontSize: 12, flexShrink: 0 }}>×</span>
          </div>
          );
        })}
        {onNewConnection && (
          <button
            ref={plusBtnRef}
            onClick={() => setPlusOpen((o) => !o)}
            aria-label="new tab"
            aria-haspopup="menu"
            aria-expanded={plusOpen}
            style={{
              padding: "6px 10px", marginLeft: 4,
              background: "transparent", color: "var(--text-3)",
              borderRadius: "5px 5px 0 0",
              display: "flex", alignItems: "center",
              cursor: "pointer", flexShrink: 0,
            }}>
            <Plus size={14} strokeWidth={2} />
          </button>
        )}
      </div>
      {hasOverflow && (
        <div style={{
          display: "flex", alignItems: "stretch",
          borderLeft: "0.5px solid var(--border)",
          flexShrink: 0,
        }}>
          <ChromeButton
            aria-label="scroll tabs left"
            disabled={!overflow.left}
            onClick={() => scrollByPx(-160)}
          >
            <ChevronLeft size={14} />
          </ChromeButton>
          <ChromeButton
            aria-label="scroll tabs right"
            disabled={!overflow.right}
            onClick={() => scrollByPx(160)}
          >
            <ChevronRight size={14} />
          </ChromeButton>
          <ChromeButton
            ref={listBtnRef}
            aria-label="all tabs"
            aria-haspopup="menu"
            aria-expanded={listOpen}
            onClick={() => setListOpen((o) => !o)}
          >
            <List size={14} />
          </ChromeButton>
        </div>
      )}

      {listOpen && (
        <div
          ref={listPopRef}
          role="menu"
          style={{
            // Anchored to the outer TabBar wrapper (position: relative);
            // sits just under the list button at the right end.
            position: "absolute", top: "100%", right: 0, marginTop: 2,
            minWidth: 220, maxWidth: 320, maxHeight: 360, overflow: "auto",
            background: "var(--panel-2)", border: "0.5px solid var(--border)",
            borderRadius: 5, padding: 4, zIndex: 300,
            boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
          }}>
          {tabs.map((t) => (
            <div
              key={t.id}
              role="menuitem"
              onClick={() => { onSelect(t.id); setListOpen(false); }}
              style={{
                display: "flex", alignItems: "center", gap: 8,
                padding: "5px 8px", borderRadius: 3,
                fontSize: "var(--font-ui-size)",
                color: t.id === activeTabId ? "var(--text-1)" : "var(--text-2)",
                background: t.id === activeTabId ? "var(--border)" : "transparent",
                cursor: "pointer",
                opacity: t.state === "closed" ? 0.5 : 1,
              }}
              onMouseEnter={(e) => {
                if (t.id !== activeTabId) (e.currentTarget as HTMLElement).style.background = "var(--border)";
              }}
              onMouseLeave={(e) => {
                if (t.id !== activeTabId) (e.currentTarget as HTMLElement).style.background = "transparent";
              }}
            >
              <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {t.title}
              </span>
              <button
                aria-label={`close ${t.title}`}
                onClick={(e) => { e.stopPropagation(); onClose(t.id); }}
                style={{
                  color: "var(--text-3)", padding: "0 4px",
                  background: "transparent", fontSize: 12,
                }}>×</button>
            </div>
          ))}
        </div>
      )}

      {plusOpen && (
        <PlusMenu
          popRef={plusPopRef}
          anchor={plusBtnRef.current}
          savedHosts={savedHosts}
          onNewConnection={() => { setPlusOpen(false); onNewConnection?.(); }}
          onQuickConnect={(host) => { setPlusOpen(false); onConnectHost?.(host); }}
          onNewLocalTerminal={() => { setPlusOpen(false); onNewLocalTerminal?.(); }}
        />
      )}

      {ctxMenu && (
        <HostContextMenu
          x={ctxMenu.x} y={ctxMenu.y}
          items={buildCtxItems(ctxMenu.id)}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}

/**
 * Popover shown when the tab bar's + button is clicked. Three sections:
 *
 *   1. New local terminal — opens a shell on this machine (ConPTY on
 *      Windows, forkpty elsewhere).
 *   2. Quick connect — up to 6 saved hosts. Single click starts a fresh
 *      connect via `onConnectHost` (defers to App's existing dedup logic).
 *   3. New SSH connection — opens the full ConnectDialog.
 *
 * Anchor is computed once from the + button's client rect; the popover
 * uses `position: fixed` so it isn't clipped by TabBar's overflow.
 */
function PlusMenu({
  popRef, anchor, savedHosts, onNewConnection, onQuickConnect, onNewLocalTerminal,
}: {
  popRef: React.RefObject<HTMLDivElement>;
  anchor: HTMLButtonElement | null;
  savedHosts: HostInfo[];
  onNewConnection: () => void;
  onQuickConnect: (host: HostInfo) => void;
  onNewLocalTerminal: () => void;
}) {
  const t = useT();
  const rect = anchor?.getBoundingClientRect();
  const top = (rect?.bottom ?? 32) + 2;
  const left = rect?.left ?? 0;
  const quick = savedHosts;

  return (
    <div
      ref={popRef}
      role="menu"
      style={{
        position: "fixed", top, left,
        // Same width as the HOSTS drawer so quick-connect labels truncate
        // at the same point as the host list rows.
        width: "var(--drawer-w)", boxSizing: "border-box",
        background: "var(--panel-2)", border: "0.5px solid var(--border)",
        borderRadius: 6, padding: 4, zIndex: 300,
        boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
        fontSize: "var(--font-ui-size)",
      }}>
      <MenuItem
        icon={<TerminalSquare size={14} />}
        label={t("New local terminal")}
        onClick={onNewLocalTerminal}
      />
      {quick.length > 0 && (
        <>
          <MenuDivider />
          <MenuHeading>{t("Quick connect")}</MenuHeading>
          <div style={{
            maxHeight: QUICK_CONNECT_MAX_HEIGHT,
            overflowY: "auto",
            // Reserve gutter for the scrollbar so labels don't jump
            // between hover states as the scrollbar appears/disappears.
            scrollbarGutter: "stable",
          }}>
            {quick.map((h) => (
              <MenuItem
                key={h.id}
                icon={<span style={{
                  display: "inline-block", width: 6, height: 6, borderRadius: 3,
                  background: "var(--success, #7c9c80)",
                }} />}
                label={h.label || h.host}
                onClick={() => onQuickConnect(h)}
              />
            ))}
          </div>
        </>
      )}
      <MenuDivider />
      <MenuItem
        icon={<Plug size={14} />}
        label={t("New SSH connection…")}
        onClick={onNewConnection}
      />
    </div>
  );
}

function MenuItem({
  icon, label, onClick, disabled, badge,
}: {
  icon: ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  badge?: string;
}) {
  return (
    <div
      role="menuitem"
      onClick={disabled ? undefined : onClick}
      onMouseEnter={(e) => {
        if (!disabled) (e.currentTarget as HTMLElement).style.background = "var(--border)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLElement).style.background = "transparent";
      }}
      style={{
        display: "flex", alignItems: "center", gap: 10,
        padding: "6px 10px", borderRadius: 4,
        color: disabled ? "var(--text-3)" : "var(--text-1)",
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.55 : 1,
      }}>
      <span style={{ display: "inline-flex", width: 14, justifyContent: "center", color: "var(--text-2)" }}>{icon}</span>
      <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
      {badge && (
        <span style={{
          fontSize: 9, padding: "1px 5px", borderRadius: 3,
          background: "var(--border)", color: "var(--text-3)",
          textTransform: "uppercase", letterSpacing: 0.4,
        }}>{badge}</span>
      )}
    </div>
  );
}

function MenuDivider() {
  return <div style={{ height: "0.5px", background: "var(--border)", margin: "4px 2px" }} />;
}

function MenuHeading({ children }: { children: ReactNode }) {
  return (
    <div style={{
      padding: "6px 10px 2px", fontSize: 10, color: "var(--text-3)",
      textTransform: "uppercase", letterSpacing: 0.4,
    }}>{children}</div>
  );
}

// Small titlebar-height chrome button used for the three tab-strip
// controls (‹ › list). forwardRef so the parent can anchor the list
// popover to the list button.
type ChromeButtonProps = {
  children: ReactNode;
  disabled?: boolean;
  borderLeft?: boolean;
} & ButtonHTMLAttributes<HTMLButtonElement>;

const ChromeButton = forwardRef<HTMLButtonElement, ChromeButtonProps>(
  function ChromeButton({ children, disabled, borderLeft, ...rest }, ref) {
    return (
      <button
        ref={ref}
        disabled={disabled}
        {...rest}
        style={{
          width: 28, height: "100%",
          display: "flex", alignItems: "center", justifyContent: "center",
          background: "transparent",
          color: disabled ? "var(--text-3)" : "var(--text-2)",
          opacity: disabled ? 0.4 : 1,
          border: "none",
          borderLeft: borderLeft ? "0.5px solid var(--border)" : "none",
          padding: 0, cursor: disabled ? "default" : "pointer",
          flexShrink: 0,
        }}
      >{children}</button>
    );
  },
);
