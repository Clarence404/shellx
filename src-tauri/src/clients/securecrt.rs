//! SecureCRT — reads `Config/Sessions/**/*.ini`.
//!
//! Each session is an `.ini` of typed `KIND:"Key"=value` lines; folders are
//! sub-directories under `Sessions/`, so a session's group is its path below
//! `Sessions/`. The port is a hex DWORD under `[SSH2] Port`.
//!
//! SecureCRT encrypts `Password V2` with a scheme we don't reverse here, so a
//! host with one imports `Locked` — the password is set on first connect.

use super::{Client, ImportHost, ImportScan, PasswordState};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// `%APPDATA%\VanDyke\Config\Sessions`.
pub fn default_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("VanDyke").join("Config").join("Sessions"))
}

pub fn scan(dir: &Path) -> ImportScan {
    if !dir.exists() {
        return ImportScan::empty(Client::SecureCrt);
    }
    let mut hosts = Vec::new();
    walk(dir, dir, &mut hosts);
    hosts.sort_by(|a, b| a.label.cmp(&b.label));
    ImportScan {
        client: Client::SecureCrt,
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
            continue;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        // Skip the shipped defaults and folder metadata — not user hosts.
        if !name.ends_with(".ini")
            || name == "__FolderData__.ini"
            || name.starts_with("Default")
        {
            continue;
        }
        if let Some(h) = parse_session(root, &path) {
            out.push(h);
        }
    }
}

fn parse_session(root: &Path, path: &Path) -> Option<ImportHost> {
    let text = std::fs::read_to_string(path).ok()?;
    let kv = parse_ini(&text);

    // Only SSH sessions (SSH2 / SSH1). Anything else — serial, telnet, RDP —
    // isn't an SSH host.
    let proto = kv.get("Protocol Name").map(String::as_str).unwrap_or("");
    if !proto.starts_with("SSH") {
        return None;
    }
    let host = kv.get("Hostname")?.trim().to_string();
    if host.is_empty() {
        return None;
    }

    let port = kv
        .get("[SSH2] Port")
        .or_else(|| kv.get("[SSH1] Port"))
        .and_then(|h| u16::from_str_radix(h.trim(), 16).ok())
        .unwrap_or(22);
    let user = kv.get("Username").cloned().unwrap_or_default();

    let label = path.file_stem().and_then(|s| s.to_str()).unwrap_or("session").to_string();
    let group = group_from(root, path);

    let has_pw = kv.get("Password V2").is_some_and(|p| !p.trim().is_empty())
        || kv.get("Password").is_some_and(|p| !p.trim().is_empty());

    Some(ImportHost {
        label,
        host,
        port,
        user,
        auth_method: "password".into(),
        key_path: None,
        group,
        password_state: if has_pw { PasswordState::Locked } else { PasswordState::None },
        password: None,
    })
}

/// The folder path below `Sessions/`, `/`-joined, or `None` at the top level.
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

/// SecureCRT lines look like `S:"Hostname"=1.2.3.4` or `D:"[SSH2] Port"=16`.
/// We only need the quoted key and the value after `=`.
fn parse_ini(text: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in text.lines() {
        let line = line.trim_start_matches('\u{feff}');
        let Some(eq) = line.find('=') else { continue };
        let (lhs, rhs) = line.split_at(eq);
        let value = &rhs[1..];
        // key is the text between the first pair of double quotes.
        if let (Some(q1), Some(q2)) = (lhs.find('"'), lhs.rfind('"')) {
            if q2 > q1 {
                map.insert(lhs[q1 + 1..q2].to_string(), value.to_string());
            }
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
        let p = std::env::temp_dir().join(format!("shellx-scrt-{n}"));
        fs::create_dir_all(&p).unwrap();
        Tmp(p)
    }

    const SESSION: &str = r#"S:"Protocol Name"=SSH2
S:"Hostname"=10.0.0.5
D:"[SSH2] Port"=00000016
S:"Username"=admin
S:"Password V2"=02:abcdef
"#;

    #[test]
    fn parses_ssh_session_with_hex_port_and_locked_password() {
        let t = tmp();
        fs::write(t.0.join("prod-box.ini"), SESSION).unwrap();
        fs::write(t.0.join("Default.ini"), SESSION).unwrap(); // must be ignored
        let scan = scan(&t.0);
        assert_eq!(scan.hosts.len(), 1);
        let h = &scan.hosts[0];
        assert_eq!(h.label, "prod-box");
        assert_eq!(h.host, "10.0.0.5");
        assert_eq!(h.port, 22);
        assert_eq!(h.user, "admin");
        assert_eq!(h.password_state, PasswordState::Locked);
    }

    #[test]
    fn folder_subdirs_become_the_group() {
        let t = tmp();
        let sub = t.0.join("Clients").join("acme");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("web.ini"), SESSION).unwrap();
        let scan = scan(&t.0);
        assert_eq!(scan.hosts[0].group.as_deref(), Some("Clients/acme"));
    }

    #[test]
    fn non_ssh_session_is_ignored() {
        let t = tmp();
        fs::write(
            t.0.join("serial.ini"),
            "S:\"Protocol Name\"=Serial\nS:\"Hostname\"=COM1\n",
        )
        .unwrap();
        assert!(scan(&t.0).hosts.is_empty());
    }
}
