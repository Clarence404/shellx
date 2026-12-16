import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { RefreshCw, FolderPlus, Plus, PlugZap, Unplug, Link2, Link2Off } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useRailFiles } from "../state/railFiles";
import { useFollowTerminal } from "../state/followTerminal";
import { useSessions } from "../state/sessions";
import { useHostsStore } from "../state/hosts";
import { useEditsStore } from "../state/edits";
import { useSettingsStore } from "../state/settings";
import {
  sftpMkdir, sftpRename, sftpRemoveFile, sftpRemoveDirRecursive, shellCwd,
} from "../ipc/sftp";
import { sftpUpload, sftpDownload, sftpUploadDir, sftpDownloadDir, newGesture } from "../ipc/transfers";
import { localIsDir } from "../ipc/local";
import { HostDropdown } from "./HostDropdown";
import { PathBreadcrumb } from "./PathBreadcrumb";
import { dragOutRemote } from "../dragOut";
import { FileRow, buildFolderMenuItems, type FolderMenuHandlers } from "./FileRow";
import { PaneToolbarButton } from "./PaneToolbarButton";
import { HostContextMenu } from "./HostContextMenu";
import { ConnectingPanel } from "./ConnectingPanel";
import { ErrorDialog } from "./ErrorDialog";
import { open as openDialog, confirm as confirmDialog } from "@tauri-apps/plugin-dialog";

import type { HostInfo } from "../types/host";

interface Props {
  onNewConnection: () => void;
  onConnectSavedHost?: (host: HostInfo) => void;
}

function joinPath(cwd: string, name: string): string {
  return cwd === "/" ? `/${name}` : `${cwd}/${name}`;
}

export function RemotePane({ onNewConnection, onConnectSavedHost }: Props) {
  const t = useT();
  const rightHost = useRailFiles((s) => s.rightHost);
  const rightSavedHostId = useRailFiles((s) => s.rightSavedHostId);
  const rightPath = useRailFiles((s) => s.rightPath);
  const entries = useRailFiles((s) => s.rightEntries);
  const loading = useRailFiles((s) => s.rightLoading);
  const error = useRailFiles((s) => s.rightError);
  const leftPath = useRailFiles((s) => s.leftPath);
  const selected = useRailFiles((s) => s.rightSelected);
  const sessions = useSessions((s) => s.sessions);
  const savedHosts = useHostsStore((s) => s.hosts);
  // True while the SSH handshake is in flight for the saved host this pane
  // is attached to. Drives the "Reconnecting…" transition panel in place of
  // DisconnectedPanel; flips back to false once addSession or endConnecting
  // fires (success or failure).
  const reconnecting = useSessions((s) =>
    rightSavedHostId ? !!s.connecting[rightSavedHostId] : false,
  );
  // Ref to the pane's outer div so we can hit-test the drag-drop event's
  // physical-pixel position against the pane's CSS-pixel bounding rect.
  const paneRef = useRef<HTMLDivElement | null>(null);
  const [osDragOver, setOsDragOver] = useState(false);
  const [blankMenu, setBlankMenu] = useState<{ x: number; y: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const internalDragOver = useRailFiles((s) =>
    s.currentDrag?.pane === "left" && s.currentDrag.hoverTarget === "right",
  );
  const dropHighlight = osDragOver || internalDragOver;

  // Actions are dispatched via getState() at call time rather than a
  // hook-captured reference, so each invocation always reaches the store's
  // current action (avoids stale closures across store rehydration/testing).
  // See LocalPane for the precedent.
  const setRightHost = (id: string | null) => useRailFiles.getState().setRightHost(id);
  const setRightPath = (p: string) => useRailFiles.getState().setRightPath(p);
  const loadRight = () => useRailFiles.getState().loadRight();
  const transfer = (direction: "up" | "down") => useRailFiles.getState().transfer(direction);

  // v0.5.5: derive disconnect state instead of auto-nulling rightHost.
  // A closed / removed session used to force us back to the empty picker
  // (via a useEffect that called setRightHost(null)); Option B keeps
  // rightHost around so we can render a DisconnectedPanel with the host
  // label + Reconnect action. rightSavedHostId lets us look up the saved
  // host in useHostsStore even after useSessions purges the closed
  // session (300 ms after connection:closed fires).
  const currentSession = sessions.find((s) => s.id === rightHost);
  const isDisconnected = !!rightHost && currentSession?.state !== "active";
  const savedHostForReconnect = rightSavedHostId
    ? savedHosts.find((h) => h.id === rightSavedHostId) ?? null
    : null;
  // Label to show in the HostDropdown after the closed session is
  // purged from useSessions.sessions.
  const fallbackLabel = savedHostForReconnect?.label ?? currentSession?.label ?? null;

  // Auto-adopt: if the Files pane is stuck on DisconnectedPanel for a
  // host and the user has since opened a fresh terminal to that same
  // saved host from the tab-bar + menu (or elsewhere), swap rightHost
  // over to that live session's id so the pane follows the live
  // connection. Without this, clicking Reconnect from a stale
  // DisconnectedPanel just funnels through handleConnectSavedHost, which
  // sees the existing active session and setActive()s the terminal tab
  // — but the user is on the Files view so nothing visible happens and
  // the button reads as broken ("点击没反应"). Guard on rightSavedHostId
  // so quick-connect sessions (no saved-host link) don't get swapped
  // anywhere. See sessions order → we take the most recent match so a
  // just-opened terminal wins over an older active one.
  useEffect(() => {
    if (!isDisconnected || !rightSavedHostId) return;
    const live = [...sessions].reverse().find(
      (s) => s.host_id === rightSavedHostId && s.state === "active",
    );
    if (live) {
      void useRailFiles.getState().setRightHost(live.id);
    }
  }, [isDisconnected, rightSavedHostId, sessions]);

  // When the pane transitions to disconnected, wipe any stale
  // `connecting[savedHostId]` flag left over from a previous failed
  // connect. The early-return guard in `handleConnectSavedHost`
  // consults this flag, so a stuck-true value would silently swallow
  // every subsequent Reconnect click — the exact "点击没反应" symptom.
  useEffect(() => {
    if (isDisconnected && rightSavedHostId) {
      useSessions.getState().endConnecting(rightSavedHostId);
    }
  }, [isDisconnected, rightSavedHostId]);

  // Mount-only rehydration guard: useRailFiles's initial state restores
  // rightHost/rightPath directly from localStorage (bypassing setRightHost
  // entirely), while rightEntries is never persisted and starts empty. On a
  // cold restart with a previously-selected host, that leaves the pane
  // showing a host + path but a permanently empty file list. Fire once on
  // mount to catch that case; the `entries.length === 0 && !loading` guard
  // means it's a no-op whenever setRightHost already populated things (the
  // normal host-switch path still relies solely on setRightHost's own
  // load-on-select, so this does not double-fetch on switches). Skip when
  // already disconnected — no point trying to list against a dead handle.
  useEffect(() => {
    if (rightHost && !isDisconnected && entries.length === 0 && !loading) {
      void useRailFiles.getState().loadRight();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow the terminal. This view unmounts when the rail leaves Files, so
  // a mount is also "the user just came back to Files" — the moment to
  // catch up with wherever the shell walked while they were in a terminal
  // tab. Re-probe on host change too. Pinned hosts (follow off) and probes
  // that find nothing (no /proc, a local shell) leave the pane put.
  const following = useFollowTerminal((s) => (rightHost ? !s.off[rightHost] : false));
  useEffect(() => {
    if (!rightHost || isDisconnected) return;
    if (!useFollowTerminal.getState().following(rightHost)) return;
    let cancelled = false;
    (async () => {
      try {
        const cwd = await shellCwd(rightHost);
        if (cancelled || !cwd) return;
        if (useRailFiles.getState().rightPath !== cwd) {
          await useRailFiles.getState().setRightPath(cwd);
        }
      } catch {
        // No cwd to be had (no /proc, local shell, probe failed) — leave
        // the pane where it is.
      }
    })();
    return () => { cancelled = true; };
    // `following` in deps so releasing the pin snaps straight to the
    // terminal's cwd rather than waiting for the next mount.
  }, [rightHost, isDisconnected, following]);

  // v0.5.7: unified drag-drop via Tauri's onDragDropEvent — handles
  // BOTH OS drops (paths.length > 0) AND internal pane-to-pane drags
  // from LocalPane (paths.length === 0, currentDrag in store).
  // HTML5 DataTransfer proved unreliable across WebView2 + Tauri's
  // dragDropEnabled: true. Position hit-test against paneRef's client
  // rect (CSS px) using physical-px position / devicePixelRatio.
  useEffect(() => {
    if (!rightHost || isDisconnected) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    const win = getCurrentWindow();

    win.onDragDropEvent((event) => {
      const el = paneRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const inside = (px: number, py: number) => {
        const x = px / dpr;
        const y = py / dpr;
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      };
      const p = event.payload;
      if (p.type === "over") {
        setOsDragOver(inside(p.position.x, p.position.y));
      } else if (p.type === "leave") {
        setOsDragOver(false);
      } else if (p.type === "drop") {
        setOsDragOver(false);
        if (!inside(p.position.x, p.position.y)) return;
        if (p.paths && p.paths.length > 0) {
          // OS drop — probe each path's kind and route to the recursive
          // IPC when it's a directory. Previously `sftp_upload` was
          // called unconditionally on the local path; `LocalFile::open`
          // fails silently on a directory, so Explorer folders never
          // uploaded.
          (async () => {
            // Loose files in one drop share one gesture group — one
            // strip row for the batch, like each dropped folder gets.
            const kinds = await Promise.all(p.paths.map(async (lp) => {
              try { return await localIsDir(lp); } catch { return null; }
            }));
            const files = p.paths.filter((_, i) => kinds[i] === false);
            const group = files.length >= 2
              ? newGesture(files[0].split(/[\\/]/).pop() || "unknown")
              : undefined;
            for (let i = 0; i < p.paths.length; i++) {
              if (kinds[i] === null) continue;
              const localPath = p.paths[i];
              const filename = localPath.split(/[\\/]/).pop() || "unknown";
              const remotePath = joinPath(rightPath, filename);
              try {
                if (kinds[i]) {
                  await sftpUploadDir(rightHost, localPath, remotePath);
                } else {
                  await sftpUpload(rightHost, localPath, remotePath, group);
                }
              } catch {
                /* one path's failure shouldn't halt the batch */
              }
            }
          })();
        } else {
          // Internal drag from LocalPane. Route by kind so folders
          // hit the recursive Rust IPC (v0.6 T1).
          const drag = useRailFiles.getState().currentDrag;
          useRailFiles.getState().setCurrentDrag(null);
          if (drag && drag.pane === "left") {
            const src = joinPath(leftPath, drag.name);
            const dst = joinPath(rightPath, drag.name);
            if (drag.kind === "directory") {
              void sftpUploadDir(rightHost, src, dst);
            } else {
              void sftpUpload(rightHost, src, dst);
            }
          }
        }
      }
    }).then((u) => {
      if (cancelled) { u(); return; }
      unlisten = u;
    });

    return () => { cancelled = true; unlisten?.(); };
  }, [rightHost, rightPath, leftPath, isDisconnected]);

  function handleReconnect() {
    if (savedHostForReconnect && onConnectSavedHost) {
      // Kick off the connect flow — RailFilesView's sessionCount-growth
      // watcher will update rightHost to the new session id when
      // addSession lands. rightPath is host-keyed in localStorage, so it
      // survives the id change (see persist() in railFiles.ts).
      onConnectSavedHost(savedHostForReconnect);
    }
  }

  // Folder-scope actions shared between the toolbar, the empty-area
  // right-click, and each file-row's "This folder" sub-menu. Uploads use
  // the Tauri file-picker dialog rather than the LocalPane selection
  // path (the standalone RemotePane view — dual-pane RailFiles has its
  // own local pane for pane-to-pane transfers).
  const folderActions: FolderMenuHandlers = rightHost && !isDisconnected ? {
    onNewFolder: async () => {
      const name = prompt("New folder name");
      if (!name) return;
      await sftpMkdir(rightHost, joinPath(rightPath, name));
      await loadRight();
    },
    onUpload: async () => {
      const picked = await openDialog({ multiple: true, directory: false });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      const group = paths.length >= 2
        ? newGesture(paths[0].split(/[\\/]/).pop() || "unknown")
        : undefined;
      for (const p of paths) {
        const filename = p.split(/[\\/]/).pop() || "unknown";
        const remotePath = joinPath(rightPath, filename);
        void sftpUpload(rightHost, p, remotePath, group);
      }
    },
    onRefresh: () => void loadRight(),
  } : {};

  if (!rightHost) {
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
        <div style={{
          height: 32, padding: "0 10px", display: "flex", alignItems: "center",
          background: "var(--panel-1)", borderBottom: "0.5px solid var(--border)",
        }}>
          <HostDropdown
            currentHost={null}
            onSelect={setRightHost}
            onConnectSavedHost={onConnectSavedHost}
            onNewConnection={onNewConnection}
          />
        </div>
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center",
          flexDirection: "column", gap: 12, color: "var(--text-3)" }}>
          <div style={{ fontSize: 12 }}>Pick a host to browse remote files</div>
          <button onClick={onNewConnection}
            style={{
              padding: "6px 12px", borderRadius: 5,
              background: "var(--accent-fade)", border: "0.5px solid var(--accent)",
              color: "var(--text-1)", fontSize: 12, display: "flex",
              alignItems: "center", gap: 6,
            }}>
            <Plus size={12} /> New connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={paneRef}
      data-pane="right"
      style={{
        display: "flex", flexDirection: "column", height: "100%", minHeight: 0,
        // Highlight border while dragging over the pane — both OS
        // drops (from Explorer/Finder) and internal cross-pane drags
        // from LocalPane share the same visual.
        outline: dropHighlight ? "2px dashed var(--accent)" : "none",
        outlineOffset: -2,
        transition: "outline-color 120ms ease",
        // Prevent browser text-selection during pointer-based drag.
        userSelect: "none",
        WebkitUserSelect: "none",
      }}
    >
      <div style={{
        height: 32, padding: "0 10px", display: "flex", alignItems: "center", gap: 6,
        background: "var(--panel-1)", borderBottom: "0.5px solid var(--border)",
      }}>
        <HostDropdown
          currentHost={rightHost}
          fallbackLabel={fallbackLabel}
          onSelect={setRightHost}
          onConnectSavedHost={onConnectSavedHost}
          onNewConnection={onNewConnection}
        />
        <div style={{ flex: 1 }} />
        {/* gap:0 — the buttons' own padding is the spacing; the
            toolbar's gap made the pair look unrelated. */}
        <div style={{ display: "flex", alignItems: "center" }}>
          <PaneToolbarButton
            title={following
              ? t("Following the terminal's directory")
              : t("Pinned — not following the terminal")}
            disabled={isDisconnected || !rightHost}
            active={following}
            onClick={() => { if (rightHost) useFollowTerminal.getState().toggle(rightHost); }}>
            {(size) => (following ? <Link2 size={size} /> : <Link2Off size={size} />)}
          </PaneToolbarButton>
          <PaneToolbarButton title="New folder"
            disabled={isDisconnected}
            onClick={async () => {
              const name = prompt("New folder name");
              if (!name) return;
              await sftpMkdir(rightHost, joinPath(rightPath, name));
              await loadRight();
            }}>
            {(size) => <FolderPlus size={size} />}
          </PaneToolbarButton>
          <PaneToolbarButton title="Refresh"
            disabled={isDisconnected}
            onClick={() => void loadRight()}>
            {(size) => <RefreshCw size={size} />}
          </PaneToolbarButton>
        </div>
      </div>

      {isDisconnected ? (
        reconnecting ? (
          <ConnectingPanel
            hostLabel={fallbackLabel ?? "this host"}
            title={`Reconnecting to ${fallbackLabel ?? "this host"}…`}
            subtitle="Re-establishing the SSH session."
            onCancel={() => {
              // Best-effort cancel — the underlying SSH handshake can't be
              // aborted mid-flight, so we just detach from it. If the connect
              // completes anyway, addSession still adds the session (findable
              // via the tab bar) and the connecting flag clears itself.
              if (rightSavedHostId) useSessions.getState().endConnecting(rightSavedHostId);
              setRightHost(null);
            }}
          />
        ) : (
          <DisconnectedPanel
            hostLabel={fallbackLabel ?? "this host"}
            canReconnect={!!savedHostForReconnect}
            onReconnect={handleReconnect}
            onPickDifferent={() => setRightHost(null)}
          />
        )
      ) : (
        <>
          <div style={{ height: 30, padding: "0 10px", display: "flex", alignItems: "center",
            background: "var(--panel-1)", borderBottom: "0.5px solid var(--border)" }}>
            <PathBreadcrumb path={rightPath} onNavigate={setRightPath} />
          </div>
          <div role="list" style={{ flex: 1, minHeight: 0, overflow: "auto" }}
            // outer paneRef div owns the drop handler now
            onContextMenu={(e) => {
              e.preventDefault();
              setBlankMenu({ x: e.clientX, y: e.clientY });
            }}
          >
            {error && <div style={{ padding: "8px 10px", color: "var(--error)", fontSize: 11 }}>{error}</div>}
            {loading && entries.length === 0 && (
              // Skip Loading label when we already have entries —
              // otherwise directory-transfer's per-child refresh
              // storm flickers the label above the `..` row.
              <div style={{ padding: "8px 10px", color: "var(--text-3)", fontSize: 11 }}>Loading…</div>
            )}
            {rightPath !== "" && rightPath !== "/" && (
              // Also skip when rightPath is empty — that window (between
              // setRightHost's synchronous reset and sftpRealpath resolving
              // to $HOME) briefly renders as breadcrumb "/" but `rightPath
              // !== "/"` was true for `""` so a stray ".." row showed.
              <FileRow
                name=".." kind="directory" size={0}
                onOpen={() => {
                  const parts = rightPath.split("/").filter(Boolean);
                  parts.pop();
                  void setRightPath(parts.length ? "/" + parts.join("/") : "/");
                }}
                onRename={() => {}} onDelete={() => {}} onDownload={() => {}}
                disabled
              />
            )}
            {entries.map((e) => (
              <div key={e.name}
                // Mouse-based drag (see LocalPane for rationale).
                onMouseDown={(ev) => {
                  if (ev.button !== 0) return;
                  ev.preventDefault();
                  const startX = ev.clientX, startY = ev.clientY;
                  let dragging = false;
                  const onMove = (me: MouseEvent) => {
                    if (!dragging) {
                      if (Math.hypot(me.clientX - startX, me.clientY - startY) < 5) return;
                      dragging = true;
                      document.body.style.cursor = "grabbing";
                    }
                    const el = document.elementFromPoint(me.clientX, me.clientY);
                    const paneAttr = el?.closest("[data-pane]")?.getAttribute("data-pane");
                    const hoverTarget = paneAttr === "left" || paneAttr === "right" ? paneAttr : null;
                    useRailFiles.getState().setCurrentDrag({
                      pane: "right", name: e.name,
                      kind: e.kind === "directory" ? "directory" : "file",
                      x: me.clientX, y: me.clientY,
                      hoverTarget,
                    });
                  };
                  // Pointer left the window with the button held: stage
                  // the file through the transfer queue, then let the OS
                  // carry the staged copy.
                  const onOut = (oe: MouseEvent) => {
                    if (oe.relatedTarget || !dragging) return;
                    document.removeEventListener("mousemove", onMove);
                    document.removeEventListener("mouseup", onUp);
                    document.removeEventListener("mouseout", onOut);
                    document.body.style.cursor = "";
                    useRailFiles.getState().setCurrentDrag(null);
                    if (!rightHost) return;
                    const src = joinPath(useRailFiles.getState().rightPath, e.name);
                    void dragOutRemote(e.name, async (dest) =>
                      e.kind === "directory"
                        ? (await sftpDownloadDir(rightHost, src, dest)).transferIds
                        : [await sftpDownload(rightHost, src, dest)],
                    );
                  };
                  const onUp = (up: MouseEvent) => {
                    document.removeEventListener("mousemove", onMove);
                    document.removeEventListener("mouseup", onUp);
                    document.removeEventListener("mouseout", onOut);
                    document.body.style.cursor = "";
                    if (!dragging) return;
                    const drag = useRailFiles.getState().currentDrag;
                    useRailFiles.getState().setCurrentDrag(null);
                    if (!drag || !rightHost) return;
                    const el = document.elementFromPoint(up.clientX, up.clientY);
                    const pane = el?.closest("[data-pane]")?.getAttribute("data-pane");
                    const st = useRailFiles.getState();
                    if (drag.pane === "right" && pane === "left") {
                      const src = joinPath(st.rightPath, drag.name);
                      const dst = joinPath(st.leftPath, drag.name);
                      if (drag.kind === "directory") {
                        void sftpDownloadDir(rightHost, src, dst);
                      } else {
                        void sftpDownload(rightHost, src, dst);
                      }
                    }
                  };
                  document.addEventListener("mousemove", onMove);
                  document.addEventListener("mouseup", onUp);
                  document.addEventListener("mouseout", onOut);
                }}
              >
                <FileRow
                  name={e.name} kind={e.kind} size={e.size}
                  selected={selected.includes(e.name)}
                  onClick={(ev) => useRailFiles.getState().toggleSelectRight(e.name, ev.ctrlKey || ev.metaKey || ev.shiftKey)}
                  onOpen={() => {
                    if (e.kind === "directory") { void setRightPath(joinPath(rightPath, e.name)); return; }
                    // Double-click edits in place when the user opted in;
                    // otherwise it downloads to the local pane (original).
                    if (useSettingsStore.getState().doubleClickEdit) {
                      useEditsStore.getState().requestOpen(rightHost, joinPath(rightPath, e.name));
                    } else {
                      void sftpDownload(rightHost, joinPath(rightPath, e.name), joinPath(leftPath, e.name));
                    }
                  }}
                  onOpenInEditor={() =>
                    useEditsStore.getState().requestOpen(rightHost, joinPath(rightPath, e.name))
                  }
                  onRename={async (newName) => {
                    if (!newName || newName === e.name) return;
                    await sftpRename(rightHost, joinPath(rightPath, e.name), joinPath(rightPath, newName));
                    await loadRight();
                  }}
                  onDelete={async () => {
                    // window.confirm is async here (dialog plugin shim) —
                    // it must be awaited or the guard never guards.
                    if (!(await confirmDialog(`Delete "${e.name}"?`))) return;
                    try {
                      if (e.kind === "directory") {
                        await sftpRemoveDirRecursive(rightHost, joinPath(rightPath, e.name));
                      } else {
                        await sftpRemoveFile(rightHost, joinPath(rightPath, e.name));
                      }
                    } catch (err) {
                      // The SFTP subsystem could refuse for a bunch of
                      // reasons (permission, still-open file handle on a
                      // freshly-uploaded row, name with unusual bytes on
                      // a server that can't stat it). Silent failure was
                      // the pre-v0.6.1 pattern — surface the message so
                      // the user knows what happened.
                      setErrorMsg(`Delete failed: ${err}`);
                    }
                    await loadRight();
                  }}
                  onDownload={() => {
                    const src = joinPath(rightPath, e.name);
                    const dst = joinPath(leftPath, e.name);
                    if (e.kind === "directory") {
                      void sftpDownloadDir(rightHost, src, dst);
                    } else {
                      void sftpDownload(rightHost, src, dst);
                    }
                  }}
                  folderActions={folderActions}
                />
              </div>
            ))}
          </div>
        </>
      )}
      {blankMenu && (
        <HostContextMenu
          x={blankMenu.x} y={blankMenu.y}
          items={buildFolderMenuItems(folderActions, t)}
          onClose={() => setBlankMenu(null)}
        />
      )}
      <ErrorDialog message={errorMsg} onClose={() => setErrorMsg(null)} />
    </div>
  );
}

// Rendered in place of the file list when RemotePane's rightHost points
// to a session that's closed or already purged. Reconnect is only
// offered when we still know the saved-host id (quick-connect sessions
// were never saved, so there's nothing to reconnect to — user must pick
// a different host).
function DisconnectedPanel({
  hostLabel, canReconnect, onReconnect, onPickDifferent,
}: {
  hostLabel: string;
  canReconnect: boolean;
  onReconnect: () => void;
  onPickDifferent: () => void;
}) {
  return (
    <div style={{
      flex: 1, minHeight: 0, display: "flex", flexDirection: "column",
      alignItems: "center", justifyContent: "center",
      gap: 14, padding: "24px 20px", textAlign: "center",
    }}>
      <Unplug size={28} color="var(--warn)" strokeWidth={1.5} />
      <div>
        <div style={{ color: "var(--text-1)", fontSize: 13, marginBottom: 4 }}>
          Connection to {hostLabel} closed
        </div>
        <div style={{ color: "var(--text-3)", fontSize: 11 }}>
          {canReconnect
            ? "The SSH session ended. Reconnect to keep browsing."
            : "The SSH session ended. This was a quick-connect — pick a saved host to continue."}
        </div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        {canReconnect && (
          <button onClick={onReconnect}
            style={{
              padding: "6px 14px", borderRadius: 5,
              background: "var(--accent)", color: "var(--text-on-accent)",
              border: "none", fontSize: 12, fontWeight: 500,
              display: "inline-flex", alignItems: "center", gap: 6,
              cursor: "pointer",
            }}>
            <PlugZap size={12} /> Reconnect
          </button>
        )}
        <button onClick={onPickDifferent}
          style={{
            padding: "6px 14px", borderRadius: 5,
            background: "transparent", color: "var(--text-2)",
            border: "0.5px solid var(--border)", fontSize: 11,
            cursor: "pointer",
          }}>
          Pick different host
        </button>
      </div>
    </div>
  );
}

