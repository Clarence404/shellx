import { create } from "zustand";
import { useToasts, SHORT_TOAST_MS } from "./toasts";
import { translate } from "../i18n";
import { useSettingsStore } from "./settings";

/**
 * Whether the per-pane activity rail is showing.
 *
 * One switch for the whole window rather than one per pane: the rail is
 * chrome, and chrome that comes and goes pane by pane is worse than
 * either state. Remembered across launches the same way the host-group
 * collapse is — localStorage, best effort, never fatal.
 */

const KEY = "shellx.paneRailCollapsed";
/** Set once the "here is how to get it back" toast has been shown. The
 *  rail folds to nothing, so the first fold must say where the way back
 *  is; every fold after that would be nagging. */
const HINT_KEY = "shellx.paneRailHintSeen";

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

/** Belt to localStorage's braces. Storage can be unavailable, and it is
 *  also wiped by anything that resets the dev profile — without this the
 *  "first fold" hint fires on every fold, which is precisely the nagging
 *  it exists to avoid. At most one per run, whatever storage does. */
let hintedThisRun = false;

/** True the first time the rail is folded away; the caller shows the
 *  hint and marks it seen. */
export function takeFirstFoldHint(): boolean {
  if (hintedThisRun) return false;
  hintedThisRun = true;
  try {
    if (localStorage.getItem(HINT_KEY) === "1") return false;
    localStorage.setItem(HINT_KEY, "1");
    return true;
  } catch {
    // No storage, so no memory of having shown it across launches —
    // once per run beats never telling someone how to get the rail back.
    return true;
  }
}

/** Tests only: a fresh run. */
export function resetFoldHintForTests(): void {
  hintedThisRun = false;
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

/**
 * The one entry point everything folds through — the rail's own button,
 * the context menus and the keyboard chord.
 *
 * Folding takes the rail to nothing at all, so the very first fold says
 * where the way back is. Once is enough: after that the right-click
 * menu and Ctrl+1..4 are the way this person works.
 */
export function toggleRail(): void {
  usePaneRail.getState().toggle();
  if (!usePaneRail.getState().collapsed) return;
  if (!takeFirstFoldHint()) return;
  const t = (k: string) => translate(useSettingsStore.getState().language, k);
  useToasts.getState().show({
    title: t("Activity rail hidden"),
    body: t("Right-click the pane, or press Ctrl+1 to Ctrl+4, to switch views."),
    ttl: SHORT_TOAST_MS,
  });
}
