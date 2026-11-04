import { Monitor, Folder, Network, Activity } from "lucide-react";
import { useSessions } from "../state/sessions";
import { useHostsStore } from "../state/hosts";
import { useSettingsStore } from "../state/settings";
import { activitiesFor, clampActivity } from "../state/activities";
import type { ActivityKind } from "../types/connection";
import { useT } from "../i18n";

/**
 * Terminal / Files / Tunnels / Monitor for one session, in exactly one
 * place per pane: the pane's own header row (see PaneHeader in
 * PaneLayout), at the right end, in all four activities.
 *
 * Until v1.2 it was icon-only and it moved — docked at the right end of
 * the files / tunnels / monitor header rows, but floating over the
 * terminal's top-right corner at 42% opacity, which is the view people
 * actually sit in. Three unlabelled icons that fade out and change place
 * are three icons nobody remembers; hence one labelled segmented control
 * that never moves.
 */

const ICON: Record<ActivityKind, (size: number) => React.ReactNode> = {
  terminal: (size) => <Monitor size={size} />,
  files: (size) => <Folder size={size} />,
  tunnel: (size) => <Network size={size} />,
  monitor: (size) => <Activity size={size} />,
};

export function ActivitySwitcher({ sessionId }: { sessionId: string }) {
  const t = useT();
  const session = useSessions((s) => s.sessions.find((x) => x.id === sessionId));
  const wanted = useSessions((s) => s.activeActivity[sessionId]);
  const hosts = useHostsStore((s) => s.hosts);
  const systemFontSize = useSettingsStore((s) => s.systemFontSize);
  const mode = hosts.find((h) => h.id === (session?.host_id ?? ""))?.connection_mode
    ?? "terminal_only";
  const options = activitiesFor(session, mode);
  const current = clampActivity(wanted, options);
  // Same floor as PaneToolbarButton: legible at the slider's minimum.
  const iconSize = Math.max(13, systemFontSize);

  // One activity is no choice — a local shell gets no control at all.
  if (options.length < 2) return null;

  return (
    <span
      data-pane-activities
      style={{
        display: "inline-flex", alignItems: "center", gap: 1, flex: "none",
        padding: 2, borderRadius: 7,
        background: "var(--panel-1)", border: "1px solid var(--border-hi)",
      }}
    >
      {options.map((o) => (
        <ActivityButton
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
    </span>
  );
}

function ActivityButton({ label, icon, active, onClick }: {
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
        display: "inline-flex", alignItems: "center", gap: 5,
        padding: "4px 9px", borderRadius: 5, border: "none",
        cursor: "pointer", whiteSpace: "nowrap", lineHeight: 1,
        fontSize: "calc(var(--font-ui-size) - 1px)",
        fontWeight: active ? 600 : 400,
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
