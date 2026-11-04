import { Monitor, Folder, Network, Activity, ChevronRight } from "lucide-react";
import type { MenuItem } from "./HostContextMenu";
import { useSessions } from "../state/sessions";
import { useHostsStore } from "../state/hosts";
import { useSettingsStore } from "../state/settings";
import { usePaneRail, toggleRail } from "../state/paneRail";
import { activitiesFor, clampActivity } from "../state/activities";
import type { ActivityKind } from "../types/connection";
import { useT } from "../i18n";

/**
 * Terminal / Files / Tunnels / Monitor for one session, as a rail down
 * the pane's right edge — the same icon-over-label language as the app's
 * own activity rail on the left, except this one belongs to one pane.
 *
 * Until v1.2 it was icon-only and it moved: docked at the right end of
 * the files / tunnels / monitor header rows, but floating over the
 * terminal's top-right corner at 42% opacity, which is the view people
 * actually sit in. Three unlabelled icons that fade out and change place
 * are three icons nobody remembers. The rail is always on, always
 * labelled, and in the same place in all four activities; it costs the
 * pane width rather than a row, so a terminal keeps every line.
 *
 * It folds away to nothing at all for anyone who wants the width back —
 * one switch for the whole window, remembered across launches. Folded,
 * the way back is the right-click menu (every pane menu carries the same
 * block, see activityMenuItems) and Ctrl+1..4; the first fold says so in
 * a toast, because a control that leaves no trace has to.
 */

const ICON: Record<ActivityKind, (size: number) => React.ReactNode> = {
  terminal: (size) => <Monitor size={size} />,
  files: (size) => <Folder size={size} />,
  tunnel: (size) => <Network size={size} />,
  monitor: (size) => <Activity size={size} />,
};

export function PaneActivityRail({ sessionId }: { sessionId: string }) {
  const t = useT();
  const session = useSessions((s) => s.sessions.find((x) => x.id === sessionId));
  const wanted = useSessions((s) => s.activeActivity[sessionId]);
  const hosts = useHostsStore((s) => s.hosts);
  const systemFontSize = useSettingsStore((s) => s.systemFontSize);
  const collapsed = usePaneRail((s) => s.collapsed);
  const mode = hosts.find((h) => h.id === (session?.host_id ?? ""))?.connection_mode
    ?? "terminal_only";
  const options = activitiesFor(session, mode);
  const current = clampActivity(wanted, options);
  // Same floor as PaneToolbarButton: legible at the slider's minimum.
  const iconSize = Math.max(14, systemFontSize + 1);

  // One activity is no choice — a local shell gets no rail at all, and
  // no handle to unfold one either.
  if (options.length < 2) return null;

  // Folded means gone: no strip, no handle, no 13px of chrome. The
  // right-click menus and the keyboard are the way back.
  if (collapsed) return null;

  return (
    <div
      data-pane-activities
      style={{
        flex: "none", width: 48, display: "flex", flexDirection: "column",
        alignItems: "center", gap: 2, padding: "6px 0 4px",
        background: "var(--panel-2)", borderLeft: "1px solid var(--border)",
      }}
    >
      {options.map((o) => (
        <RailButton
          key={o.id}
          label={t(o.label)}
          icon={ICON[o.id](iconSize)}
          active={o.id === current}
          onClick={() => {
            useSessions.getState().setActive(sessionId);
            useSessions.getState().setActivity(sessionId, o.id);
          }}
        />
      ))}
      <button
        title={t("Hide the activity rail")}
        aria-label={t("Hide the activity rail")}
        onClick={(e) => { e.stopPropagation(); toggleRail(); }}
        style={{
          marginTop: "auto", width: 40, height: 20, borderRadius: 6, border: "none",
          background: "transparent", color: "var(--text-3)", cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}
        onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--border)"; }}
        onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "transparent"; }}
      >
        <ChevronRight size={13} />
      </button>
    </div>
  );
}

function RailButton({ label, icon, active, onClick }: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      style={{
        width: 40, padding: "6px 0 5px", borderRadius: 7, border: "none",
        display: "flex", flexDirection: "column", alignItems: "center", gap: 3,
        cursor: "pointer", lineHeight: 1.1,
        fontSize: "calc(var(--font-ui-size) - 4px)",
        fontWeight: active ? 700 : 400,
        background: active ? "var(--accent-fade)" : "transparent",
        color: active ? "var(--accent)" : "var(--text-2)",
      }}
      onMouseEnter={(e) => { if (!active) (e.currentTarget as HTMLElement).style.background = "var(--border-2)"; }}
      onMouseLeave={(e) => { if (!active) (e.currentTarget as HTMLElement).style.background = "transparent"; }}
    >
      {icon}{label}
    </button>
  );
}

/**
 * The activity block every context menu carries: jump straight to a
 * view, then fold the rail away or bring it back.
 *
 * Listing the views rather than only "show the activity rail" is what
 * makes folding a way of working instead of a penalty — otherwise every
 * switch costs unfold, click, fold. Returns nothing for a session with
 * one activity, so a local shell's menu is left alone.
 */
export function activityMenuItems(
  sessionId: string,
  t: (key: string) => string,
): MenuItem[] {
  const { sessions, activeActivity } = useSessions.getState();
  const session = sessions.find((x) => x.id === sessionId);
  const mode = useHostsStore.getState().hosts
    .find((h) => h.id === (session?.host_id ?? ""))?.connection_mode ?? "terminal_only";
  const options = activitiesFor(session, mode);
  if (options.length < 2) return [];
  const current = clampActivity(activeActivity[sessionId], options);
  const collapsed = usePaneRail.getState().collapsed;

  return [
    { kind: "separator" },
    { kind: "section", label: t("Switch to") },
    ...options.map((o, i): MenuItem => ({
      label: `${t(o.label)}${o.id === current ? " ✓" : ""}  (Ctrl+${i + 1})`,
      icon: ICON[o.id](12),
      onClick: () => {
        useSessions.getState().setActive(sessionId);
        useSessions.getState().setActivity(sessionId, o.id);
      },
    })),
    { kind: "separator" },
    {
      label: `${collapsed ? t("Show the activity rail") : t("Hide the activity rail")}  (Ctrl+Shift+A)`,
      icon: <ChevronRight size={12} style={{ transform: collapsed ? "rotate(180deg)" : undefined }} />,
      onClick: () => toggleRail(),
    },
  ];
}

/**
 * A pane's place in visual order, worn by the pane header and by its tab.
 * Two panes look alike and two tabs look alike; the number is what says
 * this tab is that pane. Filled on the focused one, so clicking a pane
 * lights up its tab and nothing else.
 */
export function PaneBadge({ position, focused }: { position: number; focused: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        flex: "none", minWidth: 14, height: 14, borderRadius: 3,
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        fontFamily: '"JetBrains Mono", var(--font-mono)',
        fontSize: "calc(var(--font-ui-size) - 4px)", lineHeight: 1,
        background: focused ? "var(--accent)" : "var(--border-hi)",
        color: focused ? "var(--text-on-accent)" : "var(--text-2)",
      }}
    >{position}</span>
  );
}
