import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/**
 * Menu content model. Backwards-compatible with the original flat list
 * shape (an object with just `label` + `onClick` renders as a clickable
 * row), and additionally supports:
 * - `kind: "separator"` — a 0.5 px divider between item groups
 * - `kind: "section"` — a small-caps subheading (no click) to label a
 *   group. Used by the file-row context menu (v0.5.6) to split
 *   file-scope actions (Download/Rename/Delete) from folder-scope
 *   actions (New folder/Upload/Refresh).
 * - `icon` — optional leading icon (any ReactNode; typically a lucide
 *   `<Icon size={12} />`).
 */
export type MenuItem =
  | {
      kind?: "item";
      label: string;
      onClick: () => void;
      variant?: "danger";
      icon?: ReactNode;
      /** Optional right-aligned preview, shown muted and monospaced and
       *  truncated — e.g. the actual value a Copy row will copy, so the
       *  menu says what each choice does rather than only naming it. */
      hint?: ReactNode;
    }
  | { kind: "separator" }
  | { kind: "section"; label: string }
  /** A row that opens a second panel on hover. For a choice with more
   *  than a couple of options — the group list — which would otherwise
   *  push the menu's own actions apart. */
  | { kind: "submenu"; label: string; icon?: ReactNode; items: MenuItem[] };

export function HostContextMenu({
  x, y, items, onClose,
}: {
  x: number; y: number; items: MenuItem[]; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  // Anchor at the requested (x, y) first, then flip on the next paint if
  // the measured menu would spill past the viewport. Rendered
  // opacity: 0 on the first paint to avoid a visible jump from
  // anchor → adjusted position.
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: y, left: x });
  const [measured, setMeasured] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 4;
    let top = y;
    let left = x;
    if (top + rect.height > vh - margin) top = Math.max(margin, y - rect.height);
    if (left + rect.width > vw - margin) left = Math.max(margin, x - rect.width);
    setPos({ top, left });
    setMeasured(true);
  }, [x, y]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleEsc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [onClose]);

  return (
    <div ref={ref} role="menu" style={{
      ...PANEL,
      position: "fixed", top: pos.top, left: pos.left,
      opacity: measured ? 1 : 0,
    }}>
      {renderItems(items, onClose)}
    </div>
  );
}

const PANEL: React.CSSProperties = {
  background: "var(--panel-2)", border: "1px solid var(--border)",
  borderRadius: 5, padding: 4, zIndex: 200,
  boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
  minWidth: 160,
};

function rowStyle(danger: boolean): React.CSSProperties {
  return {
    display: "flex", alignItems: "center", gap: 8,
    width: "100%", padding: "5px 10px",
    fontSize: "var(--font-ui-size)", textAlign: "left",
    color: danger ? "var(--error)" : "var(--text-1)",
    borderRadius: 3,
    background: "transparent",
  };
}

function renderItems(items: MenuItem[], onClose: () => void): ReactNode {
  return items.map((item, i) => {
    if ("kind" in item && item.kind === "separator") {
      return (
        <div key={`sep-${i}`} style={{
          height: "0.5px", background: "var(--border)",
          margin: "4px 2px",
        }} />
      );
    }
    if ("kind" in item && item.kind === "section") {
      return (
        <div key={`sec-${i}`} style={{
          padding: "4px 10px 2px", fontSize: 10,
          color: "var(--text-3)", fontWeight: 500,
          textTransform: "uppercase", letterSpacing: 0.8,
        }}>{item.label}</div>
      );
    }
    if ("kind" in item && item.kind === "submenu") {
      return <SubmenuRow key={`sub-${i}`} item={item} onClose={onClose} />;
    }
    const it = item as Extract<MenuItem, { onClick: () => void }>;
    return (
      <button
        key={`it-${i}`}
        role="menuitem"
        onClick={() => { it.onClick(); onClose(); }}
        style={rowStyle(it.variant === "danger")}
        onMouseEnter={(e) => (e.currentTarget.style.background = "var(--border)")}
        onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
      >
        {it.icon && (
          <span style={{
            display: "inline-flex", alignItems: "center",
            color: it.variant === "danger" ? "var(--error)" : "var(--text-2)",
          }}>{it.icon}</span>
        )}
        <span>{it.label}</span>
        {it.hint !== undefined && it.hint !== "" && (
          <span style={{
            marginLeft: "auto", paddingLeft: 14,
            fontFamily: "var(--font-mono, monospace)",
            fontSize: "calc(var(--font-ui-size) - 1px)",
            color: "var(--text-3)",
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            maxWidth: 200,
          }}>{it.hint}</span>
        )}
      </button>
    );
  });
}

/** One row that opens a second panel beside the menu. The panel is a
 *  DOM child of the row, so moving the pointer onto it never counts as
 *  leaving — and it overlaps the row by a pixel, so there is no gap to
 *  fall through on the way across. */
function SubmenuRow({ item, onClose }: {
  item: Extract<MenuItem, { kind: "submenu" }>;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"right" | "left">("right");
  const rowRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Open towards whichever side has room. A menu opened near the right
  // edge of the window would otherwise push its submenu off screen.
  useLayoutEffect(() => {
    if (!open || !rowRef.current || !panelRef.current) return;
    const row = rowRef.current.getBoundingClientRect();
    const w = panelRef.current.getBoundingClientRect().width;
    setSide(row.right + w > window.innerWidth - 4 ? "left" : "right");
  }, [open]);

  return (
    <div
      ref={rowRef}
      style={{ position: "relative" }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        // A tap opens it too: not every pointer hovers.
        onClick={() => setOpen((o) => !o)}
        style={{ ...rowStyle(false), background: open ? "var(--border)" : "transparent" }}
      >
        {item.icon && (
          <span style={{ display: "inline-flex", alignItems: "center", color: "var(--text-2)" }}>{item.icon}</span>
        )}
        <span>{item.label}</span>
        <ChevronRight size={12} style={{ marginLeft: "auto", color: "var(--text-3)" }} />
      </button>
      {open && (
        <div
          ref={panelRef}
          role="menu"
          style={{
            ...PANEL,
            position: "absolute", top: -5,
            ...(side === "right" ? { left: "calc(100% + 3px)" } : { right: "calc(100% + 3px)" }),
          }}
        >
          {/* An invisible bridge across the 3px gap, so the pointer
              never leaves the row on its way into the panel. */}
          <span aria-hidden style={{
            position: "absolute", top: 0, bottom: 0, width: 8,
            ...(side === "right" ? { left: -8 } : { right: -8 }),
          }} />
          {renderItems(item.items, onClose)}
        </div>
      )}
    </div>
  );
}
