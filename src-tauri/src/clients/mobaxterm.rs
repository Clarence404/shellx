//! MobaXterm — reads session bookmarks from `MobaXterm.ini`.
//!
//! Bookmarks live in `[Bookmarks]` / `[Bookmarks_N]` sections. Each section's
//! `SubRep=` names its folder (back-slashed for nesting); every other key is a
//! session whose value is `#<type>#<icon>%host%port%user%…`. Type 109 is SSH.
//!
//! MobaXterm keeps saved passwords in the Windows registry (under its master
//! password), not in this file, so hosts import with no password — the user
//! sets one on first connect.

use super::{Client, ImportHost, ImportScan, PasswordState};
use std::path::PathBuf;

/// SSH is MobaXterm session type 109.
const SSH_TYPE: &str = "109";

/// `%APPDATA%\MobaXterm\MobaXterm.ini`.
pub fn default_file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("MobaXterm").join("MobaXterm.ini"))
}

pub fn scan(file: &std::path::Path) -> ImportScan {
    if !file.exists() {
        return ImportScan::empty(Client::MobaXterm);
    }
    let Ok(text) = std::fs::read_to_string(file) else {
        return ImportScan::empty(Client::MobaXterm);
    };
    let mut hosts = Vec::new();
    for (group, entries) in bookmark_sections(&text) {
        for (name, value) in entries {
            if let Some(h) = parse_bookmark(&name, &value, group.as_deref()) {
                hosts.push(h);
            }
        }
    }
    hosts.sort_by(|a, b| a.label.cmp(&b.label));
    ImportScan {
        client: Client::MobaXterm,
        source: file.display().to_string(),
        found: true,
        hosts,
        skipped: Vec::new(),
    }
}

/// Collect every `[Bookmarks*]` section as (folder, entries). The folder comes
/// from `SubRep` (`\` → `/`); `ImgNum` and `SubRep` themselves aren't sessions.
fn bookmark_sections(text: &str) -> Vec<(Option<String>, Vec<(String, String)>)> {
    let mut sections = Vec::new();
    let mut in_bookmarks = false;
    let mut group: Option<String> = None;
    let mut entries: Vec<(String, String)> = Vec::new();

    let flush = |sections: &mut Vec<_>, group: &Option<String>, entries: &mut Vec<_>| {
        if !entries.is_empty() {
            sections.push((group.clone(), std::mem::take(entries)));
        }
    };

    for line in text.lines() {
        let line = line.trim_start_matches('\u{feff}');
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            flush(&mut sections, &group, &mut entries);
            let sec = &trimmed[1..trimmed.len() - 1];
            in_bookmarks = sec == "Bookmarks" || sec.starts_with("Bookmarks_");
            group = None;
            continue;
        }
        if !in_bookmarks {
            continue;
        }
        let Some(eq) = trimmed.find('=') else { continue };
        let key = trimmed[..eq].trim();
        let value = trimmed[eq + 1..].to_string();
        match key {
            "SubRep" => {
                let v = value.trim();
                group = if v.is_empty() {
                    None
                } else {
                    Some(v.replace('\\', "/"))
                };
            }
            "ImgNum" => {}
            _ => entries.push((key.to_string(), value)),
        }
    }
    flush(&mut sections, &group, &mut entries);
    sections
}

/// `#109#0%host%port%user%…` → a host. `None` for a non-SSH bookmark.
fn parse_bookmark(name: &str, value: &str, group: Option<&str>) -> Option<ImportHost> {
    let mut parts = value.split('%');
    let header = parts.next()?; // "#109#0"
    let ty = header.trim_matches('#').split('#').next().unwrap_or("");
    if ty != SSH_TYPE {
        return None;
    }
    let host = parts.next()?.trim().to_string();
    if host.is_empty() {
        return None;
    }
    let port = parts.next().and_then(|p| p.trim().parse::<u16>().ok()).unwrap_or(22);
    let user = parts.next().unwrap_or("").trim().to_string();

    Some(ImportHost {
        label: name.to_string(),
        host,
        port,
        user,
        auth_method: "password".into(),
        key_path: None,
        group: group.map(str::to_string),
        // Passwords live in the registry under the master password; not read.
        password_state: PasswordState::None,
        password: None,
    })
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
    fn write_ini(body: &str) -> (Tmp, PathBuf) {
        use std::time::{SystemTime, UNIX_EPOCH};
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("shellx-moba-{n}"));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("MobaXterm.ini");
        fs::write(&file, body).unwrap();
        (Tmp(dir), file)
    }

    #[test]
    fn parses_ssh_bookmarks_and_folders() {
        let (_t, file) = write_ini(
            "[Misc]\nPasswordsInRegistry=1\n\
             [Bookmarks]\nSubRep=\nImgNum=42\n\
             web server=#109#0%10.0.0.1%22%root%\n\
             [Bookmarks_1]\nSubRep=Prod\\DB\nImgNum=41\n\
             pg=#109#0%10.0.0.2%5432%postgres%\n\
             a wsl thing=#105#14%Ubuntu%\n",
        );
        let scan = scan(&file);
        assert_eq!(scan.hosts.len(), 2); // the WSL (#105) is skipped
        let web = scan.hosts.iter().find(|h| h.label == "web server").unwrap();
        assert_eq!(web.host, "10.0.0.1");
        assert_eq!(web.port, 22);
        assert_eq!(web.user, "root");
        assert!(web.group.is_none());
        let pg = scan.hosts.iter().find(|h| h.label == "pg").unwrap();
        assert_eq!(pg.host, "10.0.0.2");
        assert_eq!(pg.port, 5432);
        assert_eq!(pg.group.as_deref(), Some("Prod/DB"));
        assert_eq!(pg.password_state, PasswordState::None);
    }

    #[test]
    fn missing_file_is_empty() {
        assert!(!scan(std::path::Path::new("C:/no/MobaXterm.ini")).found);
    }
}
