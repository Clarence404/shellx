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
/** Set once someone has pressed "Got it" on the fold hint.
 *
 *  Deliberately not the older `…HintSeen`: that one recorded that the
 *  toast had been *displayed*, which is a different claim and not one
 *  worth inheriting — anyone carrying it never actually acknowledged
 *  anything. */
const HINT_KEY = "shellx.paneRailHintAck";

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

/**
 * Whether the fold hint has been acknowledged.
 *
 * Only the toast's own button counts. Closing the card, clicking away
 * or letting it time out are all "I did not read that", so the hint
 * comes back on the next fold — the whole point is that someone who
 * folds the rail knows how to get it back, and a toast that scrolled
 * past unread has not told them anything.
 */
export function foldHintAcknowledged(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return false;
  }
}

export function acknowledgeFoldHint(): void {
  try {
    localStorage.setItem(HINT_KEY, "1");
  } catch { /* private mode — it will ask again, which is the safe way to fail */ }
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
 * Folding takes the rail to nothing at all, so each fold says where the
 * way back is until someone presses "Got it" on the hint. Pressing it is
 * the only thing that stops it.
 */
export function toggleRail(): void {
  usePaneRail.getState().toggle();
  if (!usePaneRail.getState().collapsed) return;
  if (foldHintAcknowledged()) return;
  const t = (k: string) => translate(useSettingsStore.getState().language, k);
  useToasts.getState().show({
    title: t("Activity rail hidden"),
    body: t("Right-click the pane, or press Ctrl+1 to Ctrl+4, to switch views."),
    ttl: SHORT_TOAST_MS,
    action: { label: t("Got it"), onClick: acknowledgeFoldHint },
  });
}
