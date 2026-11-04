import { Monitor, Folder, Network, Activity, ChevronRight, ChevronLeft } from "lucide-react";
import { useSessions } from "../state/sessions";
import { useHostsStore } from "../state/hosts";
import { useSettingsStore } from "../state/settings";
import { usePaneRail } from "../state/paneRail";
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
 * It folds away to a thin tab for anyone who wants the width back — one
 * switch for the whole window, remembered across launches.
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

  if (collapsed) {
    return (
      <button
        data-pane-activities
        title={t("Show the activity rail")}
        aria-label={t("Show the activity rail")}
        onClick={(e) => { e.stopPropagation(); usePaneRail.getState().toggle(); }}
        style={{
          flex: "none", width: 13, border: "none", padding: 0, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
          background: "var(--panel-2)", borderLeft: "1px solid var(--border)",
          color: "var(--text-3)",
        }}
        onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.color = "var(--accent)"; }}
        onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.color = "var(--text-3)"; }}
      >
        <ChevronLeft size={11} />
      </button>
    );
  }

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
        onClick={(e) => { e.stopPropagation(); usePaneRail.getState().toggle(); }}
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
