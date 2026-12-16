//! PuTTY — reads saved sessions from the Windows registry under
//! `HKCU\Software\SimonTatham\PuTTY\Sessions`.
//!
//! PuTTY never stores a password, so every host imports with
//! `PasswordState::None` and no folders (PuTTY has no session grouping).
//! Session names are percent-encoded in the registry key name.

use super::{Client, ImportHost, ImportScan};

#[cfg(windows)]
const SESSIONS_PATH: &str = r"Software\SimonTatham\PuTTY\Sessions";

/// PuTTY keeps sessions in the registry, so there is no filesystem path to
/// configure; the scan always reads the current user's hive.
pub fn default_source() -> String {
    format!(r"HKCU\{}", sessions_path())
}

#[cfg(windows)]
fn sessions_path() -> &'static str {
    SESSIONS_PATH
}
#[cfg(not(windows))]
fn sessions_path() -> &'static str {
    r"Software\SimonTatham\PuTTY\Sessions"
}

/// Decode PuTTY's registry key-name escaping: `%XX` hex escapes (spaces
/// become `%20`, etc.). Anything that isn't a valid escape is kept literal.
pub fn decode_session_name(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(windows)]
pub fn scan() -> ImportScan {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let source = default_source();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(sessions) = hkcu.open_subkey(SESSIONS_PATH) else {
        // No Sessions key at all — PuTTY unused or never saved a session.
        return ImportScan::empty(Client::Putty);
    };

    let mut hosts = Vec::new();
    let skipped = Vec::new();

    for key_name in sessions.enum_keys().flatten() {
        let Ok(sess) = sessions.open_subkey(&key_name) else { continue };

        // Only SSH sessions. A missing Protocol value predates the setting
        // and is treated as ssh, PuTTY's own default for a saved session.
        let protocol: String = sess.get_value("Protocol").unwrap_or_else(|_| "ssh".into());
        if !protocol.eq_ignore_ascii_case("ssh") {
            continue;
        }

        let host: String = sess.get_value("HostName").unwrap_or_default();
        if host.trim().is_empty() {
            continue;
        }

        let port: u32 = sess.get_value("PortNumber").unwrap_or(22);
        let user: String = sess.get_value("UserName").unwrap_or_default();
        let key_file: String = sess.get_value("PublicKeyFile").unwrap_or_default();
        let has_key = !key_file.trim().is_empty();

        hosts.push(ImportHost {
            label: decode_session_name(&key_name),
            host,
            port: port.clamp(1, u16::MAX as u32) as u16,
            user,
            auth_method: if has_key { "publickey" } else { "password" }.into(),
            key_path: if has_key { Some(key_file) } else { None },
            group: None,
            // PuTTY stores no password; the user sets one after import.
            password_state: super::PasswordState::None,
            password: None,
        });
    }

    hosts.sort_by(|a, b| a.label.cmp(&b.label));

    ImportScan {
        client: Client::Putty,
        source,
        found: true,
        hosts,
        skipped,
    }
}

#[cfg(not(windows))]
pub fn scan() -> ImportScan {
    // PuTTY sessions live in the Windows registry; nothing to read elsewhere.
    ImportScan::empty(Client::Putty)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_escapes_in_session_names() {
        assert_eq!(decode_session_name("prod%20web"), "prod web");
        assert_eq!(decode_session_name("plain"), "plain");
        // A lone percent or bad escape stays literal.
        assert_eq!(decode_session_name("100%done"), "100%done");
        assert_eq!(decode_session_name("a%2Fb"), "a/b");
    }
}
