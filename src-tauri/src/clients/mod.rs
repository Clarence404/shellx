//! Importing saved sessions from other SSH clients.
//!
//! Each supported client stores its hosts differently — FinalShell as JSON
//! files, PuTTY in the registry, Xshell/SecureCRT/MobaXterm as their own
//! config formats — but the question we ask of all of them is the same:
//! which concrete machines can I offer the user to import, with what user,
//! port, auth and (where the client saved one and we can recover it) password.
//!
//! The per-client scanners all return [`ImportScan`], so the frontend treats
//! every source identically: a preview list it can tick, plus a `skipped`
//! list that explains — rather than silently drops — anything that isn't a
//! plain importable host.
//!
//! Recovering a saved password means reversing the client's own obfuscation
//! of secrets the user already holds, into our own keychain. We never print a
//! recovered password or write it anywhere but the keychain the user is
//! importing into.

use serde::{Deserialize, Serialize};

pub mod finalshell;
pub mod mobaxterm;
pub mod putty;
pub mod securecrt;
pub mod xshell;

/// Which third-party client a scan targets.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Client {
    FinalShell,
    Putty,
    Xshell,
    MobaXterm,
    SecureCrt,
}

/// Why a saved password could not be offered alongside its host.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PasswordState {
    /// Recovered and ready to import into the keychain.
    Recovered,
    /// The client saved no password for this host (e.g. key-only, or PuTTY,
    /// which never stores one).
    None,
    /// A password exists but is locked behind a master password / OS-account
    /// binding we can't reverse here. The host still imports; the user fills
    /// the password in afterward.
    Locked,
}

/// One machine we can offer to import, with everything already resolved to
/// shellx's own host fields.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportHost {
    /// The session's display name in the source client; becomes the label.
    pub label: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// "password" or "publickey", matching shellx's `auth_method`.
    pub auth_method: String,
    /// Private key path when the client named one. `~` left for shellx.
    pub key_path: Option<String>,
    /// Folder path in the source client, flattened to one label with `/`
    /// between levels, or `None` for a top-level session. Becomes the group.
    pub group: Option<String>,
    /// Whether a password came with this host, and if not, why.
    pub password_state: PasswordState,
    /// The recovered password, present only when `password_state` is
    /// `Recovered`. Carried to the keychain, never logged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
}

/// Why an entry in the source could not be offered as a host at all.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedHost {
    /// How the entry identified itself in the source (name or alias).
    pub label: String,
    /// Human-readable reason, e.g. "not an SSH session (RDP)".
    pub reason: String,
}

/// The result of scanning one client's storage.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportScan {
    pub client: Client,
    /// Where the data was read from, for display. Empty when nothing was found.
    pub source: String,
    /// True when the client's storage was present at all.
    pub found: bool,
    pub hosts: Vec<ImportHost>,
    pub skipped: Vec<SkippedHost>,
}

impl ImportScan {
    /// The honest answer for a client that isn't installed or has no sessions.
    pub fn empty(client: Client) -> Self {
        ImportScan {
            client,
            source: String::new(),
            found: false,
            hosts: Vec::new(),
            skipped: Vec::new(),
        }
    }
}

/// Scan one client's default storage. An `explicit` path overrides the
/// default (for a hand-picked file/dir in the UI); clients whose data lives
/// in the registry ignore it.
pub fn scan(client: Client, explicit: Option<&std::path::Path>) -> ImportScan {
    match client {
        Client::FinalShell => {
            let dir = explicit
                .map(|p| p.to_path_buf())
                .or_else(finalshell::default_dir);
            match dir {
                Some(d) => finalshell::scan(&d),
                None => ImportScan::empty(client),
            }
        }
        Client::Putty => putty::scan(),
        Client::Xshell => {
            let dir = explicit.map(|p| p.to_path_buf()).or_else(xshell::default_dir);
            match dir {
                Some(d) => xshell::scan(&d),
                None => ImportScan::empty(client),
            }
        }
        Client::SecureCrt => {
            let dir = explicit.map(|p| p.to_path_buf()).or_else(securecrt::default_dir);
            match dir {
                Some(d) => securecrt::scan(&d),
                None => ImportScan::empty(client),
            }
        }
        Client::MobaXterm => {
            let file = explicit.map(|p| p.to_path_buf()).or_else(mobaxterm::default_file);
            match file {
                Some(f) => mobaxterm::scan(&f),
                None => ImportScan::empty(client),
            }
        }
    }
}

/// Whether a client has anything to offer, cheap enough to run for all of
/// them when the import dialog opens. `hosts` is the count that survived the
/// scan, so the UI can grey out a client with zero importable sessions.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ClientPresence {
    pub client: Client,
    pub found: bool,
    pub hosts: usize,
}

/// Run every client's scan and report what each turned up.
pub fn detect() -> Vec<ClientPresence> {
    [
        Client::FinalShell,
        Client::Putty,
        Client::Xshell,
        Client::MobaXterm,
        Client::SecureCrt,
    ]
    .into_iter()
    .map(|client| {
        let s = scan(client, None);
        ClientPresence {
            client,
            found: s.found,
            hosts: s.hosts.len(),
        }
    })
    .collect()
}
