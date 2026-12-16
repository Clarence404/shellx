//! Xshell — reads `*.xsh` session files (plain `[Section]`/`Key=Value` INI).
//!
//! Sessions live under `Documents\NetSarang Computer\<version>\Xshell\
//! Sessions\`; sub-directories there are folders, so a session's group is its
//! path below `Sessions/`.
//!
//! Xshell encrypts the stored password (tied to the Windows account), which
//! we don't reverse here, so a host with one imports `Locked`.

use super::{Client, ImportHost, ImportScan, PasswordState};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Newest `…\NetSarang Computer\<version>\Xshell\Sessions`, or `None` if
/// Xshell has never stored a session.
pub fn default_dir() -> Option<PathBuf> {
    let base = dirs::document_dir()?.join("NetSarang Computer");
    let mut candidates: Vec<PathBuf> = std::fs::read_dir(&base)
        .ok()?
        .flatten()
        .map(|e| e.path().join("Xshell").join("Sessions"))
        .filter(|p| p.is_dir())
        .collect();
    // Highest version directory name wins (lexicographic is fine for "7"/"8").
    candidates.sort();
    candidates.pop()
}

pub fn scan(dir: &Path) -> ImportScan {
    if !dir.exists() {
        return ImportScan::empty(Client::Xshell);
    }
    let mut hosts = Vec::new();
    walk(dir, dir, &mut hosts);
    hosts.sort_by(|a, b| a.label.cmp(&b.label));
    ImportScan {
        client: Client::Xshell,
        source: dir.display().to_string(),
        found: true,
        hosts,
        skipped: Vec::new(),
    }
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<ImportHost>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk(root, &path, out);
        } else if path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("xsh")) {
            if let Some(h) = parse_session(root, &path) {
                out.push(h);
            }
        }
    }
}

fn parse_session(root: &Path, path: &Path) -> Option<ImportHost> {
    let text = std::fs::read_to_string(path).ok()?;
    let kv = parse_ini(&text);

    // Only SSH. Xshell also does SFTP/TELNET/SERIAL/RLOGIN under Protocol.
    let proto = kv.get("CONNECTION/Protocol").map(String::as_str).unwrap_or("SSH");
    if !proto.eq_ignore_ascii_case("SSH") {
        return None;
    }
    let host = kv.get("CONNECTION/Host")?.trim().to_string();
    if host.is_empty() {
        return None;
    }
    let port = kv
        .get("CONNECTION/Port")
        .and_then(|p| p.trim().parse::<u16>().ok())
        .unwrap_or(22);
    let user = kv
        .get("CONNECTION:AUTHENTICATION/UserName")
        .cloned()
        .unwrap_or_default();
    let method = kv
        .get("CONNECTION:AUTHENTICATION/Method")
        .map(String::as_str)
        .unwrap_or("");
    let has_pw = kv
        .get("CONNECTION:AUTHENTICATION/Password")
        .is_some_and(|p| !p.trim().is_empty());

    let label = path.file_stem().and_then(|s| s.to_str()).unwrap_or("session").to_string();
    let group = group_from(root, path);

    // "Public Key" method → key auth; otherwise password.
    let is_key = method.to_lowercase().contains("key");
    Some(ImportHost {
        label,
        host,
        port,
        user,
        auth_method: if is_key { "publickey" } else { "password" }.into(),
        key_path: None,
        group,
        password_state: if !is_key && has_pw {
            PasswordState::Locked
        } else {
            PasswordState::None
        },
        password: None,
    })
}

fn group_from(root: &Path, session: &Path) -> Option<String> {
    let rel = session.strip_prefix(root).ok()?;
    let parent = rel.parent()?;
    if parent.as_os_str().is_empty() {
        return None;
    }
    let parts: Vec<String> = parent
        .components()
        .filter_map(|c| c.as_os_str().to_str().map(str::to_string))
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

/// Parse `[Section]` / `Key=Value` into `Section/Key` → value. Colons in a
/// section name are kept (Xshell uses `[CONNECTION:AUTHENTICATION]`).
fn parse_ini(text: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut section = String::new();
    for line in text.lines() {
        let line = line.trim_start_matches('\u{feff}').trim();
        if line.is_empty() || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].to_string();
            continue;
        }
        if let Some(eq) = line.find('=') {
            let key = line[..eq].trim();
            let val = line[eq + 1..].trim();
            map.insert(format!("{section}/{key}"), val.to_string());
        }
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn tmp() -> Tmp {
        use std::time::{SystemTime, UNIX_EPOCH};
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let p = std::env::temp_dir().join(format!("shellx-xsh-{n}"));
        fs::create_dir_all(&p).unwrap();
        Tmp(p)
    }

    const XSH: &str = "[CONNECTION]\r\nHost=192.168.1.10\r\nPort=2200\r\nProtocol=SSH\r\n\
        [CONNECTION:AUTHENTICATION]\r\nUserName=ops\r\nMethod=Password\r\nPassword=u8xENC==\r\n";

    #[test]
    fn parses_ssh_session_as_locked_password() {
        let t = tmp();
        fs::write(t.0.join("edge.xsh"), XSH).unwrap();
        let scan = scan(&t.0);
        assert_eq!(scan.hosts.len(), 1);
        let h = &scan.hosts[0];
        assert_eq!(h.label, "edge");
        assert_eq!(h.host, "192.168.1.10");
        assert_eq!(h.port, 2200);
        assert_eq!(h.user, "ops");
        assert_eq!(h.password_state, PasswordState::Locked);
    }

    #[test]
    fn folder_becomes_group() {
        let t = tmp();
        let sub = t.0.join("asia");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("tokyo.xsh"), XSH).unwrap();
        assert_eq!(scan(&t.0).hosts[0].group.as_deref(), Some("asia"));
    }

    #[test]
    fn public_key_method_imports_without_locked_password() {
        let t = tmp();
        fs::write(
            t.0.join("k.xsh"),
            "[CONNECTION]\nHost=h\nProtocol=SSH\n[CONNECTION:AUTHENTICATION]\nMethod=Public Key\n",
        )
        .unwrap();
        let h = &scan(&t.0).hosts[0];
        assert_eq!(h.auth_method, "publickey");
        assert_eq!(h.password_state, PasswordState::None);
    }
}
