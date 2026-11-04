import { create } from "zustand";

/**
 * Whether the per-pane activity rail is showing.
 *
 * One switch for the whole window rather than one per pane: the rail is
 * chrome, and chrome that comes and goes pane by pane is worse than
 * either state. Remembered across launches the same way the host-group
 * collapse is — localStorage, best effort, never fatal.
 */

const KEY = "shellx.paneRailCollapsed";

export function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function saveCollapsed(collapsed: boolean): void {
  try {
    if (collapsed) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch { /* private mode — fine, it just won't be remembered */ }
}

interface PaneRailState {
  collapsed: boolean;
  toggle(): void;
  set(collapsed: boolean): void;
}

export const usePaneRail = create<PaneRailState>((set) => ({
  collapsed: loadCollapsed(),
  toggle: () => set((s) => {
    saveCollapsed(!s.collapsed);
    return { collapsed: !s.collapsed };
  }),
  set: (collapsed) => {
    saveCollapsed(collapsed);
    set({ collapsed });
  },
}));
