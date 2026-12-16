import { useEffect, useMemo, useRef, useState } from "react";
import { Download, KeyRound, Lock, FolderTree } from "lucide-react";
import { clientImportDetect, clientImportScan } from "../ipc/clientImport";
import { useHostsStore } from "../state/hosts";
import type { ClientPresence, ImportClient, ImportHost, ImportScan } from "../types/clientImport";
import { useT } from "../i18n";

interface Props {
  open: boolean;
  onClose: () => void;
}

const CLIENTS: { id: ImportClient; name: string }[] = [
  { id: "finalShell", name: "FinalShell" },
  { id: "xshell", name: "Xshell" },
  { id: "secureCrt", name: "SecureCRT" },
  { id: "mobaXterm", name: "MobaXterm" },
  { id: "putty", name: "PuTTY" },
];

/** A host already saved under the same address is not worth a duplicate. */
function isDuplicate(entry: ImportHost, saved: { host: string; port: number; username: string }[]) {
  return saved.some(
    (h) =>
      h.host.toLowerCase() === entry.host.toLowerCase() &&
      h.port === entry.port &&
      h.username.toLowerCase() === entry.user.toLowerCase(),
  );
}

/** Row identity — label + address is unique enough within one client's scan. */
const keyOf = (h: ImportHost) => `${h.label}@${h.host}:${h.port}`;

/**
 * Import saved sessions from another SSH client. Pick a client along the top,
 * tick the hosts to bring over, and import. Rows already saved start
 * unchecked. Passwords come across when the client stored them in a form we
 * can read (Recovered); where it didn't, or couldn't be read (Locked), the
 * host still imports and the password is set on first connect.
 */
export function ClientImport({ open, onClose }: Props) {
  const t = useT();
  const hosts = useHostsStore((s) => s.hosts);
  const addHost = useHostsStore((s) => s.addHost);

  const [presence, setPresence] = useState<ClientPresence[] | null>(null);
  const [client, setClient] = useState<ImportClient | null>(null);
  const [scan, setScan] = useState<ImportScan | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const mouseDownInsideRef = useRef(false);

  // Detect which clients have anything, and open on the first that does.
  useEffect(() => {
    if (!open) return;
    setPresence(null);
    setClient(null);
    setScan(null);
    setErr(null);
    setDone(null);
    setBusy(false);
    let cancelled = false;
    clientImportDetect()
      .then((list) => {
        if (cancelled) return;
        setPresence(list);
        const first = list.find((p) => p.found && p.hosts > 0) ?? list.find((p) => p.found);
        setClient(first?.client ?? "finalShell");
      })
      .catch((e) => { if (!cancelled) setErr(String(e)); });
    return () => { cancelled = true; };
  }, [open]);

  // Scan the chosen client.
  useEffect(() => {
    if (!open || !client) return;
    setScan(null);
    setDone(null);
    let cancelled = false;
    clientImportScan(client)
      .then((result) => {
        if (cancelled) return;
        setScan(result);
        const saved = useHostsStore.getState().hosts;
        setChecked(Object.fromEntries(result.hosts.map((h) => [keyOf(h), !isDuplicate(h, saved)])));
      })
      .catch((e) => { if (!cancelled) setErr(String(e)); });
    return () => { cancelled = true; };
  }, [open, client]);

  const duplicates = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const h of scan?.hosts ?? []) map[keyOf(h)] = isDuplicate(h, hosts);
    return map;
  }, [scan, hosts]);

  if (!open) return null;

  const selected = (scan?.hosts ?? []).filter((h) => checked[keyOf(h)]);
  const allChecked = !!scan?.hosts.length && selected.length === scan.hosts.length;

  const countFor = (id: ImportClient) => presence?.find((p) => p.client === id)?.hosts ?? 0;

  async function handleImport() {
    if (!selected.length) return;
    setBusy(true);
    setErr(null);
    let added = 0;
    const failures: string[] = [];
    for (const entry of selected) {
      try {
        await addHost({
          label: entry.label,
          host: entry.host,
          port: entry.port,
          username: entry.user,
          auth_method: entry.authMethod,
          key_path: entry.keyPath ?? null,
          group_name: entry.group ?? null,
          // Only a recovered password is carried; Locked/None leave it unset
          // so the connect dialog asks on first use.
          ...(entry.passwordState === "recovered" && entry.password
            ? { password: entry.password }
            : {}),
        });
        added++;
      } catch (e) {
        failures.push(`${entry.label}: ${String(e)}`);
      }
    }
    setBusy(false);
    setDone(added);
    if (failures.length) setErr(failures.join("\n"));
    else onClose();
  }

  return (
    <div
      role="dialog"
      aria-label="import from client"
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)",
        display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100,
      }}
      onMouseDown={(e) => { mouseDownInsideRef.current = e.target !== e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && !mouseDownInsideRef.current) onClose(); }}
    >
      <div style={{
        background: "var(--panel-2)", borderRadius: 8, border: "1px solid var(--border)",
        width: 540, maxHeight: "82vh", display: "flex", flexDirection: "column",
      }}>
        {/* Header */}
        <div style={{ padding: "16px 20px 12px", borderBottom: "1px solid var(--border)" }}>
          <h3 style={{ fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
            <Download size={14} strokeWidth={2} />
            {t("Import from another client")}
          </h3>
        </div>

        {/* Client picker */}
        <div style={{
          display: "flex", gap: 6, padding: "10px 20px", flexWrap: "wrap",
          borderBottom: "1px solid var(--border)",
        }}>
          {CLIENTS.map((c) => {
            const p = presence?.find((x) => x.client === c.id);
            const has = !!p && p.found && p.hosts > 0;
            const active = client === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setClient(c.id)}
                disabled={!presence}
                title={has ? `${p!.hosts} ${t("hosts")}` : t("No sessions found")}
                style={{
                  padding: "4px 10px", borderRadius: 6, fontSize: 12, fontWeight: 600,
                  border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
                  background: active ? "var(--accent-fade, var(--panel-1))" : "transparent",
                  color: active ? "var(--accent)" : has ? "var(--text-1)" : "var(--text-3)",
                  cursor: "pointer", display: "flex", alignItems: "center", gap: 6,
                }}
              >
                {c.name}
                {presence && (
                  <span style={{
                    fontSize: 10, padding: "0 5px", borderRadius: 8, minWidth: 14, textAlign: "center",
                    background: has ? "var(--accent)" : "var(--panel-1)",
                    color: has ? "#fff" : "var(--text-3)",
                  }}>{p?.hosts ?? 0}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 20px" }}>
          {scan?.source && (
            <div style={{
              fontSize: 11, color: "var(--text-3)", marginBottom: 8,
              fontFamily: "var(--font-mono, monospace)", overflowWrap: "anywhere",
            }}>{scan.source}</div>
          )}

          {!scan && !err && (
            <div style={{ fontSize: 12, color: "var(--text-3)", padding: "24px 0", textAlign: "center" }}>
              {t("Reading")}…
            </div>
          )}

          {scan && scan.hosts.length === 0 && (
            <div style={{ fontSize: 12, color: "var(--text-3)", padding: "24px 0", textAlign: "center" }}>
              {t("No sessions found")}
            </div>
          )}

          {!!scan?.hosts.length && (
            <>
              <label style={{
                display: "flex", alignItems: "center", gap: 8, fontSize: 11,
                color: "var(--text-3)", paddingBottom: 6, borderBottom: "1px solid var(--border)",
              }}>
                <input
                  type="checkbox"
                  aria-label="Select all"
                  checked={allChecked}
                  onChange={(e) =>
                    setChecked(Object.fromEntries(scan.hosts.map((h) => [keyOf(h), e.target.checked])))
                  }
                />
                {selected.length} / {scan.hosts.length} {t("selected")}
              </label>

              {scan.hosts.map((h) => {
                const k = keyOf(h);
                return (
                  <label key={k} style={{
                    display: "flex", alignItems: "flex-start", gap: 8,
                    padding: "8px 0", borderBottom: "1px solid var(--border)",
                    fontSize: 12, cursor: "pointer",
                  }}>
                    <input
                      type="checkbox"
                      checked={!!checked[k]}
                      onChange={(e) => setChecked((c) => ({ ...c, [k]: e.target.checked }))}
                      style={{ marginTop: 2 }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 600, color: "var(--text-1)" }}>{h.label}</span>
                        {duplicates[k] && <Badge tone="muted">{t("Already saved")}</Badge>}
                        {h.group && (
                          <Badge tone="muted"><FolderTree size={9} strokeWidth={2.5} /> {h.group}</Badge>
                        )}
                        {h.authMethod === "publickey" && (
                          <Badge tone="muted"><KeyRound size={9} strokeWidth={2.5} /> {t("key")}</Badge>
                        )}
                        {h.passwordState === "recovered" && <Badge tone="ok">{t("password")}</Badge>}
                        {h.passwordState === "locked" && (
                          <Badge tone="warn"><Lock size={9} strokeWidth={2.5} /> {t("set password after")}</Badge>
                        )}
                      </div>
                      <div style={{
                        fontSize: 11, color: "var(--text-3)", marginTop: 2,
                        fontFamily: "var(--font-mono, monospace)",
                        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                      }}>
                        {h.user ? `${h.user}@` : ""}{h.host}:{h.port}
                      </div>
                    </div>
                  </label>
                );
              })}
            </>
          )}

          {!!scan?.skipped.length && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--text-3)" }}>
                {t("Skipped")} ({scan.skipped.length})
              </div>
              {scan.skipped.map((s, i) => (
                <div key={`${s.label}-${i}`} style={{
                  fontSize: 11, color: "var(--text-3)", marginTop: 4,
                  display: "flex", gap: 8, justifyContent: "space-between",
                }}>
                  <span style={{
                    fontFamily: "var(--font-mono, monospace)",
                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                  }}>{s.label}</span>
                  <span style={{ flexShrink: 0 }}>{s.reason}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{
          padding: "12px 20px", borderTop: "1px solid var(--border)",
          display: "flex", flexDirection: "column", gap: 8,
        }}>
          {done !== null && (
            <div style={{ fontSize: 11, color: "var(--success)" }}>{t("Imported")} {done}</div>
          )}
          {err && (
            <div style={{ fontSize: 11, color: "var(--error)", whiteSpace: "pre-wrap" }}>{err}</div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={onClose}
              style={{ flex: 1, padding: "6px 10px", borderRadius: 5, color: "var(--text-2)" }}
            >
              {t("Cancel")}
            </button>
            <button
              type="button"
              disabled={busy || selected.length === 0}
              onClick={() => void handleImport()}
              style={{
                flex: 1, padding: "6px 10px", borderRadius: 5,
                background: selected.length ? "var(--accent)" : "var(--panel-1)",
                color: selected.length ? "#fff" : "var(--text-3)",
                border: "1px solid var(--border)",
                fontWeight: 600, fontSize: 12, opacity: busy ? 0.6 : 1,
              }}
            >
              {busy ? `${t("Importing")}…` : `${t("Import")} ${selected.length || ""}`.trim()}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Badge({ tone, children }: { tone: "muted" | "warn" | "ok"; children: React.ReactNode }) {
  const bg = tone === "warn" ? "var(--warn-fade)" : tone === "ok" ? "var(--success-fade)" : "var(--panel-1)";
  const fg = tone === "warn" ? "var(--warn)" : tone === "ok" ? "var(--success)" : "var(--text-3)";
  return (
    <span style={{
      fontSize: 10, padding: "1px 5px", borderRadius: 4,
      display: "inline-flex", alignItems: "center", gap: 3,
      background: bg, color: fg, border: "1px solid var(--border)",
    }}>
      {children}
    </span>
  );
}
