import { useEffect, useRef, useState } from "react";
import {
  Folder, File as FileIcon,
  FileText, FileCode, FileJson, FileImage, FileArchive,
  FileTerminal, FileAudio, FileVideo, FileLock, FileSpreadsheet,
  Database, Download, Edit, Trash2, FolderPlus, Upload, RefreshCw,
  ArrowRightToLine, FilePen,
  type LucideIcon,
} from "lucide-react";
import { HostContextMenu, type MenuItem } from "./HostContextMenu";
import { useT } from "../i18n";
import { useIconSizes } from "../state/settings";
import type { EntryKind } from "../types/sftp";

/** Folder-scope actions the file-row context menu can offer under a
 *  "This folder" section, plus what an empty-area right-click surfaces.
 *  All three are optional — pass whichever the current pane supports. */
export interface FolderMenuHandlers {
  onNewFolder?: () => void;
  onUpload?: () => void;
  onRefresh?: () => void;
}

/** Build the "This folder" section as MenuItems. Used by FileRow's
 *  extended context menu AND by empty-area right-click handlers in
 *  LocalPane / RemotePane / FileBrowserView (via buildFolderMenuItems). */
export function buildFolderMenuItems(h: FolderMenuHandlers, t: (key: string) => string): MenuItem[] {
  const items: MenuItem[] = [];
  if (h.onNewFolder) items.push({
    label: t("New folder"), onClick: h.onNewFolder,
    icon: <FolderPlus size={12} />,
  });
  if (h.onUpload) items.push({
    label: t("Upload here"), onClick: h.onUpload,
    icon: <Upload size={12} />,
  });
  if (h.onRefresh) items.push({
    label: t("Refresh"), onClick: h.onRefresh,
    icon: <RefreshCw size={12} />,
  });
  return items;
}

const EXT_ICON: Record<string, [LucideIcon, string]> = {
  // text / config
  txt: [FileText, "var(--text-3)"], md: [FileText, "var(--text-3)"],
  log: [FileText, "var(--text-3)"], conf: [FileText, "var(--text-3)"],
  cfg: [FileText, "var(--text-3)"], ini: [FileText, "var(--text-3)"],
  rst: [FileText, "var(--text-3)"], env: [FileText, "var(--text-3)"],
  // code
  js: [FileCode, "#f2c8a2"], ts: [FileCode, "#f2c8a2"],
  jsx: [FileCode, "#f2c8a2"], tsx: [FileCode, "#f2c8a2"],
  py: [FileCode, "#f2c8a2"], rs: [FileCode, "#f2c8a2"],
  go: [FileCode, "#f2c8a2"], c: [FileCode, "#f2c8a2"],
  cpp: [FileCode, "#f2c8a2"], h: [FileCode, "#f2c8a2"],
  hpp: [FileCode, "#f2c8a2"], java: [FileCode, "#f2c8a2"],
  rb: [FileCode, "#f2c8a2"], php: [FileCode, "#f2c8a2"],
  kt: [FileCode, "#f2c8a2"], swift: [FileCode, "#f2c8a2"],
  cs: [FileCode, "#f2c8a2"], lua: [FileCode, "#f2c8a2"],
  html: [FileCode, "#f2c8a2"], css: [FileCode, "#f2c8a2"],
  scss: [FileCode, "#f2c8a2"], vue: [FileCode, "#f2c8a2"],
  // data
  json: [FileJson, "#a6e3a1"], yaml: [FileJson, "#a6e3a1"],
  yml: [FileJson, "#a6e3a1"], toml: [FileJson, "#a6e3a1"],
  xml: [FileJson, "#a6e3a1"],
  // image
  png: [FileImage, "#7c5cff"], jpg: [FileImage, "#7c5cff"],
  jpeg: [FileImage, "#7c5cff"], gif: [FileImage, "#7c5cff"],
  svg: [FileImage, "#7c5cff"], webp: [FileImage, "#7c5cff"],
  bmp: [FileImage, "#7c5cff"], ico: [FileImage, "#7c5cff"],
  // archive
  zip: [FileArchive, "#f2c8a2"], tar: [FileArchive, "#f2c8a2"],
  gz: [FileArchive, "#f2c8a2"], bz2: [FileArchive, "#f2c8a2"],
  xz: [FileArchive, "#f2c8a2"], "7z": [FileArchive, "#f2c8a2"],
  rar: [FileArchive, "#f2c8a2"],
  // shell / script
  sh: [FileTerminal, "#a6e3a1"], bash: [FileTerminal, "#a6e3a1"],
  zsh: [FileTerminal, "#a6e3a1"], fish: [FileTerminal, "#a6e3a1"],
  bat: [FileTerminal, "#a6e3a1"], cmd: [FileTerminal, "#a6e3a1"],
  ps1: [FileTerminal, "#a6e3a1"],
  // audio / video
  mp3: [FileAudio, "#7c5cff"], wav: [FileAudio, "#7c5cff"],
  flac: [FileAudio, "#7c5cff"], ogg: [FileAudio, "#7c5cff"],
  mp4: [FileVideo, "#7c5cff"], mov: [FileVideo, "#7c5cff"],
  avi: [FileVideo, "#7c5cff"], mkv: [FileVideo, "#7c5cff"],
  webm: [FileVideo, "#7c5cff"],
  // secrets / keys
  pem: [FileLock, "#f28779"], key: [FileLock, "#f28779"],
  crt: [FileLock, "#f28779"], cer: [FileLock, "#f28779"],
  pub: [FileLock, "#f28779"],
  // db / spreadsheet
  db: [Database, "#a6e3a1"], sqlite: [Database, "#a6e3a1"],
  sql: [Database, "#a6e3a1"],
  csv: [FileSpreadsheet, "#a6e3a1"], xls: [FileSpreadsheet, "#a6e3a1"],
  xlsx: [FileSpreadsheet, "#a6e3a1"], tsv: [FileSpreadsheet, "#a6e3a1"],
};

function iconForFile(name: string, kind: EntryKind): { Icon: LucideIcon; color: string } {
  if (kind === "directory") return { Icon: Folder, color: "var(--text-2)" };
  // Strip leading dots (dotfiles) before checking the extension, but only for
  // extension lookup — files like `.env`, `.zshrc` still get their base match.
  const stem = name.replace(/^\.+/, "");
  const dot = stem.lastIndexOf(".");
  const ext = dot > 0 ? stem.slice(dot + 1).toLowerCase() : stem.toLowerCase();
  const hit = EXT_ICON[ext];
  if (hit) return { Icon: hit[0], color: hit[1] };
  return { Icon: FileIcon, color: "var(--text-3)" };
}

interface Props {
  name: string;
  kind: EntryKind;
  size: number;
  onOpen: () => void;
  onRename: (newName: string) => void;
  onDelete: () => void;
  /** Optional: shows a `Download` item in the file-scope section. Only
   *  meaningful for remote panes — LocalPane doesn't pass it because
   *  "download a local file" has no defined semantics. */
  onDownload?: () => void;
  /** Optional (remote files only): shows "Open in external editor" — edits
   *  a temp copy locally and uploads back on save. Guarded to non-dirs. */
  onOpenInEditor?: () => void;
  /** Optional: shows a `Send to remote →` item in the file-scope
   *  section. LocalPane passes this when the RemotePane has an active
   *  host, so the user can upload the individual row without needing
   *  to multi-select + click the ⇄ splitter button. Symmetric to
   *  onDownload on the remote side. */
  onSendToRemote?: () => void;
  disabled?: boolean;
  selected?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  /** Optional folder-scope handlers. When any are provided, the row's
   *  right-click menu appends a "This folder" section (see Design #3).
   *  Undefined leaves the menu at just file-scope actions (back-compat). */
  folderActions?: FolderMenuHandlers;
  /** Appended to the row's right-click menu verbatim. The session file
   *  browser passes the activity block through here: the rows cover the
   *  whole pane, so without it a right-click in a full listing offers no
   *  way to leave for the monitor or the terminal. */
  extraItems?: MenuItem[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(1)} ${units[i]}`;
}

export function FileRow({ name, kind, size, onOpen, onRename, onDelete, onDownload, onOpenInEditor, onSendToRemote, disabled, selected, onClick, folderActions, extraItems }: Props) {
  const t = useT();
  const iconSizes = useIconSizes();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const [hovered, setHovered] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (renaming) inputRef.current?.focus();
  }, [renaming]);

  function handleContextMenu(e: React.MouseEvent) {
    // A disabled row (`..`) claims nothing, so the event travels on to
    // the pane, which answers with the activity menu.
    if (disabled) return;
    e.preventDefault();
    // Stop propagation so the pane's empty-area onContextMenu doesn't
    // ALSO fire and double-open a menu. FileRow claims the click.
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY });
  }

  function startRename() {
    setDraft(name);
    setRenaming(true);
  }

  function commitRename() {
    setRenaming(false);
    if (draft.trim() && draft !== name) onRename(draft.trim());
  }

  function cancelRename() {
    setRenaming(false);
    setDraft(name);
  }

  // File-scope actions. In v0.6 T1, Download / Send to remote also
  // apply to directories — the parent pane dispatches to the recursive
  // Rust IPC (`sftp_upload_dir` / `sftp_download_dir`). Section header
  // adapts to whether the row is a file or a directory.
  const isDir = kind === "directory";
  const items: MenuItem[] = [
    { kind: "section", label: isDir ? t("This folder") : t("This file") },
    ...(onOpenInEditor && !isDir ? [{
      label: t("Open in external editor"), onClick: onOpenInEditor,
      icon: <FilePen size={12} />,
    } as MenuItem] : []),
    ...(onDownload ? [{
      label: t("Download"), onClick: onDownload,
      icon: <Download size={12} />,
    } as MenuItem] : []),
    ...(onSendToRemote ? [{
      label: t("Send to remote"), onClick: onSendToRemote,
      icon: <ArrowRightToLine size={12} />,
    } as MenuItem] : []),
    { label: t("Rename"), onClick: startRename, icon: <Edit size={12} /> },
    { label: t("Delete"), onClick: onDelete, variant: "danger", icon: <Trash2 size={12} /> },
  ];
  const folderItems = folderActions ? buildFolderMenuItems(folderActions, t) : [];
  if (folderItems.length > 0) {
    items.push({ kind: "separator" });
    // When the row itself is a directory, the first section already read
    // "This folder" — the parent-scope group needs a different label to
    // avoid two identical section headers stacked next to each other.
    items.push({ kind: "section", label: isDir ? t("Parent folder") : t("This folder") });
    items.push(...folderItems);
  }
  if (extraItems) items.push(...extraItems);

  const { Icon, color: iconColor } = iconForFile(name, kind);

  return (
    <>
      <div
        role="listitem"
        aria-selected={selected || undefined}
        onClick={disabled ? undefined : onClick}
        onDoubleClick={onOpen}
        onContextMenu={handleContextMenu}
        // Disabled rows (the `..` parent-nav pseudo-entry) skip hover
        // tracking: during a pointer-based drag the cursor transits the
        // `..` row on its way to a drop target and each mouseenter/leave
        // would flash the row's background between transparent and the
        // border tint. `..` is not a real, actionable row anyway — no
        // hover feedback expected.
        onMouseEnter={disabled ? undefined : () => setHovered(true)}
        onMouseLeave={disabled ? undefined : () => setHovered(false)}
        style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "var(--pad-row-y) var(--pad-row-x)", fontSize: "var(--font-files-size)",
          fontFamily: '"JetBrains Mono", var(--font-mono)',
          color: disabled ? "var(--text-3)" : "var(--text-1)",
          background: selected ? "var(--accent-fade)" : hovered ? "var(--border)" : "transparent",
          cursor: "pointer",
        }}
      >
        <Icon size={iconSizes.md} color={iconColor} />
        {renaming ? (
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              else if (e.key === "Escape") cancelRename();
            }}
            onBlur={commitRename}
            style={{
              flex: 1, background: "var(--panel-1)", color: "var(--text-1)",
              border: "1px solid var(--accent)", borderRadius: 4,
              padding: "2px 6px", fontSize: 12,
              fontFamily: '"JetBrains Mono", var(--font-mono)',
            }}
          />
        ) : (
          <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {name}
          </span>
        )}
        {!renaming && kind !== "directory" && (
          <span style={{ color: "var(--text-3)", fontSize: 10, minWidth: 56, textAlign: "right" }}>
            {formatBytes(size)}
          </span>
        )}
      </div>
      {menu && (
        <HostContextMenu
          x={menu.x} y={menu.y} items={items}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
