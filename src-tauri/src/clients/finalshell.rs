//! FinalShell — reads its `conn/` directory of per-session JSON files.
//!
//! Each host is `conn/<id>_connect_config.json`; folders are
//! `conn/<id>/folder.json`, each naming its own parent, so a session's
//! group is the chain of folder names from the root down to it.
//!
//! FinalShell stores each password with its own in-house obfuscation that
//! isn't one of the documented client schemes and doesn't go through any
//! crypto library we can read it out of, so passwords are reported
//! `Locked` — the host imports, the user re-enters the password once.

use super::{Client, ImportHost, ImportScan, PasswordState, SkippedHost};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// `%LOCALAPPDATA%\finalshell\conn` on Windows; the equivalent data dir
/// elsewhere. `None` only when the OS exposes no local-data directory.
pub fn default_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("finalshell").join("conn"))
}

struct Folder {
    name: String,
    parent: String,
}

/// Read every session under `dir`. A missing directory is an empty,
/// `found: false` result rather than an error — FinalShell simply isn't
/// installed, or has no sessions yet.
pub fn scan(dir: &Path) -> ImportScan {
    if !dir.exists() {
        return ImportScan::empty(Client::FinalShell);
    }

    let mut folders: HashMap<String, Folder> = HashMap::new();
    let mut host_files: Vec<PathBuf> = Vec::new();

    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                if let Some(v) = read_json(&path.join("folder.json")) {
                    let id = str_field(&v, "id");
                    if !id.is_empty() {
                        folders.insert(
                            id,
                            Folder {
                                name: str_field(&v, "name"),
                                parent: parent_of(&v),
                            },
                        );
                    }
                }
            } else if path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.ends_with("_connect_config.json"))
            {
                host_files.push(path);
            }
        }
    }

    let mut hosts = Vec::new();
    let mut skipped = Vec::new();

    for path in &host_files {
        let Some(v) = read_json(path) else { continue };
        let name = str_field(&v, "name");

        // FinalShell tags SSH sessions with conection_type 100 (its own
        // misspelling). Anything else — a local shell, a different
        // protocol — isn't a host shellx can open over SSH.
        let ctype = v.get("conection_type").and_then(Value::as_i64).unwrap_or(100);
        if ctype != 100 {
            skipped.push(SkippedHost {
                label: label_for(&name, &v),
                reason: format!("not an SSH session (type {ctype})"),
            });
            continue;
        }

        let host = str_field(&v, "host");
        if host.is_empty() {
            skipped.push(SkippedHost {
                label: label_for(&name, &v),
                reason: "no host address".into(),
            });
            continue;
        }

        let port = v.get("port").and_then(Value::as_u64).unwrap_or(22) as u16;
        let user = str_field(&v, "user_name");
        let group = resolve_group(&parent_of(&v), &folders);

        // authentication_type 2 is key auth; everything else is a password.
        // FinalShell keeps the key material elsewhere and we don't follow it
        // here, so a key host imports without a key path for the user to set.
        let auth_type = v
            .get("authentication_type")
            .and_then(Value::as_i64)
            .unwrap_or(1);
        let (auth_method, password_state) = if auth_type == 2 {
            ("publickey".to_string(), PasswordState::None)
        } else {
            let has_pw = v
                .get("password")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty());
            (
                "password".to_string(),
                if has_pw {
                    PasswordState::Locked
                } else {
                    PasswordState::None
                },
            )
        };

        hosts.push(ImportHost {
            label: if name.is_empty() { host.clone() } else { name },
            host,
            port,
            user,
            auth_method,
            key_path: None,
            group,
            password_state,
            password: None,
        });
    }

    hosts.sort_by(|a, b| a.label.cmp(&b.label));

    ImportScan {
        client: Client::FinalShell,
        source: dir.display().to_string(),
        found: true,
        hosts,
        skipped,
    }
}

fn str_field(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn parent_of(v: &Value) -> String {
    let p = str_field(v, "parent_id");
    if p.is_empty() {
        "root".into()
    } else {
        p
    }
}

fn label_for(name: &str, v: &Value) -> String {
    if !name.is_empty() {
        return name.to_string();
    }
    let host = str_field(v, "host");
    if host.is_empty() {
        "(unnamed)".into()
    } else {
        host
    }
}

/// Walk the folder chain from a session's immediate parent up to the root,
/// joining the names with `/`. `None` for a top-level session.
fn resolve_group(parent: &str, folders: &HashMap<String, Folder>) -> Option<String> {
    if parent.is_empty() || parent == "root" {
        return None;
    }
    let mut parts = Vec::new();
    let mut cur = parent.to_string();
    // Guard against a corrupt file that makes the chain cyclic.
    for _ in 0..32 {
        if cur == "root" || cur.is_empty() {
            break;
        }
        let Some(folder) = folders.get(&cur) else { break };
        parts.push(folder.name.clone());
        cur = folder.parent.clone();
    }
    if parts.is_empty() {
        return None;
    }
    parts.reverse();
    Some(parts.join("/"))
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write(dir: &Path, name: &str, body: &str) {
        fs::write(dir.join(name), body).unwrap();
    }

    #[test]
    fn missing_dir_is_empty_not_found() {
        let scan = scan(Path::new("C:/nope/finalshell/conn/does-not-exist"));
        assert!(!scan.found);
        assert!(scan.hosts.is_empty());
    }

    #[test]
    fn reads_a_password_host_as_locked() {
        let tmp = tempdir();
        write(
            tmp.path(),
            "aaa_connect_config.json",
            r#"{"name":"web","host":"10.0.0.1","port":2222,"user_name":"deploy",
                "conection_type":100,"authentication_type":1,"password":"ENC","parent_id":"root"}"#,
        );
        let scan = scan(tmp.path());
        assert_eq!(scan.hosts.len(), 1);
        let h = &scan.hosts[0];
        assert_eq!(h.label, "web");
        assert_eq!(h.host, "10.0.0.1");
        assert_eq!(h.port, 2222);
        assert_eq!(h.user, "deploy");
        assert_eq!(h.auth_method, "password");
        assert_eq!(h.password_state, PasswordState::Locked);
        assert!(h.password.is_none());
        assert!(h.group.is_none());
    }

    #[test]
    fn a_host_with_no_saved_password_is_none_not_locked() {
        let tmp = tempdir();
        write(
            tmp.path(),
            "a_connect_config.json",
            r#"{"name":"x","host":"h","conection_type":100,"authentication_type":1,"password":""}"#,
        );
        assert_eq!(scan(tmp.path()).hosts[0].password_state, PasswordState::None);
    }

    #[test]
    fn nested_folders_become_a_slash_path_group() {
        let tmp = tempdir();
        fs::create_dir(tmp.path().join("f1")).unwrap();
        write(
            &tmp.path().join("f1"),
            "folder.json",
            r#"{"id":"f1","name":"prod","parent_id":"root"}"#,
        );
        fs::create_dir(tmp.path().join("f2")).unwrap();
        write(
            &tmp.path().join("f2"),
            "folder.json",
            r#"{"id":"f2","name":"db","parent_id":"f1"}"#,
        );
        write(
            tmp.path(),
            "h_connect_config.json",
            r#"{"name":"pg","host":"10.0.0.9","conection_type":100,"parent_id":"f2"}"#,
        );
        let scan = scan(tmp.path());
        assert_eq!(scan.hosts[0].group.as_deref(), Some("prod/db"));
    }

    #[test]
    fn a_non_ssh_session_is_skipped_with_a_reason() {
        let tmp = tempdir();
        write(
            tmp.path(),
            "a_connect_config.json",
            r#"{"name":"winbox","host":"10.0.0.2","conection_type":1}"#,
        );
        let scan = scan(tmp.path());
        assert!(scan.hosts.is_empty());
        assert_eq!(scan.skipped.len(), 1);
        assert_eq!(scan.skipped[0].label, "winbox");
    }

    #[test]
    fn key_auth_host_imports_without_a_locked_password() {
        let tmp = tempdir();
        write(
            tmp.path(),
            "a_connect_config.json",
            r#"{"name":"k","host":"h","conection_type":100,"authentication_type":2,"password":"ENC"}"#,
        );
        let h = &scan(tmp.path()).hosts[0];
        assert_eq!(h.auth_method, "publickey");
        assert_eq!(h.password_state, PasswordState::None);
    }

    // Minimal tempdir without pulling a dev-dependency: a unique path under
    // the OS temp dir, created now and removed on drop.
    struct TempDir(PathBuf);
    impl TempDir {
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn tempdir() -> TempDir {
        use std::time::{SystemTime, UNIX_EPOCH};
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let p = std::env::temp_dir().join(format!("shellx-fs-test-{n}"));
        fs::create_dir_all(&p).unwrap();
        TempDir(p)
    }
}
